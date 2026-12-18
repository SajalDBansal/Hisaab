/**
 * Add or edit an item: tax (HSN + GST rate, hidden when the firm has no GST), units, prices and stock.
 */
import { router } from "expo-router";
import { backOrReplace } from "@/navigation";
import { useMemo, useState } from "react";
import { BookScopeField, useBookScope } from "@/components/BookScopeField";
import { Switch, View } from "react-native";
import {
  canSeeCosts,
  checkItem,
  formatINR,
  itemWarnings,
  marginPercent,
  parseRupees,
  suggestItemCode,
  itemTaxType,
  TAX_TYPES,
  taxTypeLabel,
  type GstRate,
  type TaxType,
  type Item,
  type ItemInput,
  fieldsFor,
  type CustomFieldValues,
} from "@repo/core";
import {
  AmountField,
  Button,
  Card,
  Checkbox,
  Chip,
  FooterBar,
  Header,
  Notice,
  Screen,
  TextField,
  Txt,
  showError,
  CustomFieldInputs,
} from "@/components";
import { toRupeeText } from "@/data/labels";
import { setPicked } from "@/data/picked";
import { useData } from "@/data/DataProvider";
import {
  useCustomFields,
  useItems,
  useSaveItem,
  useUnits,
} from "@/data/queries";
import { AddUnitSheet } from "./AddUnitSheet";
import { useGodowns } from "@/data/godownHooks";
import { useFeature } from "@/data/queries";
import { godownChoices, nextInternalBarcode } from "@repo/core";
import { ScanButton } from "@/components/ScanButton";
import { useGstMode } from "@/data/gstMode";
import { colors, space } from "@/theme";
import { ItemInput as ItemInputSchema } from "@repo/contracts";
import {
  OpeningLotsEditor,
  openingLotDrafts,
  openingLotsInput,
} from "./OpeningLotsEditor";

const RATES: GstRate[] = [5, 18, 40];
const NEW_GROUP = "+ New category";

const digitsOnly = (t: string) => t.replace(/\D/g, "");

export function ItemForm({
  item,
  used,
  pick,
  initial,
}: {
  /** A new item's name and HSN, e.g. read from a scanned bill (doc 37, T69). */
  initial?: { name?: string; hsn?: string };
  /** Editing this item; leave out to add a new one. */
  item?: Item;
  /** The item is already on bills: its unit can't change. */
  used?: boolean;
  /** Opened from a sale/purchase picker: hand the new item back to it. */
  pick?: boolean;
}) {
  const items = useItems();
  const [version] = useState(item?.version);
  const save = useSaveItem(item?.id, version);
  const unitList = useUnits();
  const others = useMemo(
    () => (items.data ?? []).map((r) => r.item),
    [items.data],
  );
  const groups = useMemo(
    () => [...new Set(others.map((i) => i.group))].sort(),
    [others],
  );

  const gst = useGstMode();
  const [name, setName] = useState(item?.name ?? initial?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [group, setGroup] = useState(item?.group ?? "");
  const [newGroup, setNewGroup] = useState(false);
  const [hsn, setHsn] = useState(item?.hsn ?? initial?.hsn ?? "");
  const [taxType, setTaxType] = useState<TaxType>(
    item ? itemTaxType(item) : "taxable",
  );
  /** The "GST applies" box: ticked for taxable and nil-rated (0%) goods. */
  const gstOnFor = (t: TaxType) => t === "taxable" || t === "nil";
  const [gstRate, setGstRate] = useState<GstRate>(
    item && item.gstRate > 0 ? item.gstRate : 18,
  );
  const gstOn = gstOnFor(taxType);
  const [unit, setUnit] = useState(item?.unit ?? "Nos");
  const [hasAlt, setHasAlt] = useState(!!item?.altUnit);
  // Which picker the "+ New unit" sheet should fill when a unit is added
  const [addingUnit, setAddingUnit] = useState<"main" | "alt" | null>(null);
  const [altName, setAltName] = useState(item?.altUnit?.name ?? "Box");
  // Switched-on units, plus whatever this item already uses (even if switched off since)
  const unitNames = useMemo(() => {
    const on = (unitList.data ?? [])
      .filter((u) => u.enabled)
      .map((u) => u.name);
    return [...new Set([...on, ...(item ? [item.unit] : [])])];
  }, [unitList.data, item]);
  const altChoices = useMemo(
    () =>
      [
        ...new Set([
          ...unitNames,
          ...(item?.altUnit ? [item.altUnit.name] : []),
        ]),
      ].filter((u) => u !== unit),
    [unitNames, unit, item],
  );
  const [altFactor, setAltFactor] = useState(
    String(item?.altUnit?.factor ?? 12),
  );
  const [purchaseText, setPurchaseText] = useState(
    toRupeeText(item?.purchasePrice ?? 0),
  );
  const [saleText, setSaleText] = useState(toRupeeText(item?.salePrice ?? 0));
  const [mrpText, setMrpText] = useState(toRupeeText(item?.mrp ?? 0));
  const [opening, setOpening] = useState(String(item?.openingStock ?? ""));
  const [separateLots, setSeparateLots] = useState(!!item?.openingLots);
  const [openingLots, setOpeningLots] = useState(() =>
    openingLotDrafts(item?.openingLots),
  );
  const [openingBookScope, setOpeningBookScope] = useBookScope();
  const [openingCost, setOpeningCost] = useState(
    toRupeeText(item?.openingCost ?? item?.purchasePrice ?? 0),
  );
  const [reorder, setReorder] = useState(String(item?.reorderLevel || ""));
  const [maxText, setMaxText] = useState(String(item?.maxStock ?? ""));
  // Minimum per godown (doc 37, T32), only while the godowns module is on.
  const godownsOn = useFeature("godowns");
  // Serial numbers (doc 37, T33).
  const serialsOn = useFeature("serials");
  const [trackSerials, setTrackSerials] = useState(!!item?.trackSerials);
  // Barcode (doc 37, T34), only while the barcodes module is on.
  const barcodesOn = useFeature("barcodes");
  const [barcode, setBarcode] = useState(item?.barcode ?? "");
  const godowns = useGodowns();
  const [levels, setLevels] = useState<Record<string, string>>(
    Object.fromEntries(
      Object.entries(item?.godownLevels ?? {}).map(([k, v]) => [k, String(v)]),
    ),
  );
  const godownLevels = godownsOn
    ? Object.fromEntries(
        Object.entries(levels)
          .map(([k, v]) => [k, Number(v || "0")] as const)
          .filter(([, v]) => v > 0),
      )
    : item?.godownLevels;
  // Item master extras (doc 37, T39)
  const [service, setService] = useState(item?.kind === "service");
  const [notForSale, setNotForSale] = useState(!!item?.notForSale);
  const [tagsText, setTagsText] = useState((item?.tags ?? []).join(", "));
  const [showErrors, setShowErrors] = useState(false);
  const customDefs = useCustomFields().data;
  const [customValues, setCustomValues] = useState<CustomFieldValues>(
    item?.customFields ?? {},
  );

  const suggestedCode = suggestItemCode(
    name || "Item",
    others.filter((o) => o.id !== item?.id),
  );
  const input: ItemInput = {
    name,
    code: code || suggestedCode,
    group: group || "General",
    hsn,
    taxType,
    gstRate: taxType === "taxable" ? gstRate : 0,
    unit,
    altUnit: hasAlt
      ? { name: altName, factor: Number(altFactor || "0") }
      : undefined,
    purchasePrice: parseRupees(purchaseText) ?? 0,
    salePrice: parseRupees(saleText) ?? 0,
    mrp: parseRupees(mrpText) ?? 0,
    openingStock: service
      ? 0
      : separateLots
        ? openingLotsInput(openingLots).reduce((sum, lot) => sum + lot.qty, 0)
        : Number(opening || "0"),
    openingLots:
      separateLots && !service ? openingLotsInput(openingLots) : undefined,
    openingCost: parseRupees(openingCost) ?? 0,
    openingBookScope: item?.openingBookScope ?? openingBookScope,
    reorderLevel: service ? 0 : Number(reorder || "0"),
    maxStock: service ? undefined : Number(maxText || "0") || undefined,
    kind: service ? "service" : "goods",
    notForSale: notForSale || undefined,
    tags: tagsText
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    ...(item?.batch && !service ? { batch: item.batch } : {}),
    ...(!service && godownLevels && Object.keys(godownLevels).length
      ? { godownLevels }
      : {}),
    // Sent outright while the module is on, so unticking switches it off.
    ...(serialsOn
      ? { trackSerials: !service && trackSerials }
      : item?.trackSerials
        ? { trackSerials: true }
        : {}),
    // Sent only while the module is on; otherwise the saved barcode is kept.
    ...(barcodesOn ? { barcode: barcode.trim() } : {}),
    customFields: customValues,
  };
  const errors = checkItem(input, others, item?.id, gst.mode);
  const err = (k: keyof typeof errors) => (showErrors ? errors[k] : undefined);
  const contract = ItemInputSchema.safeParse(input);
  const firstError =
    Object.values(errors)[0] ??
    (!contract.success ? contract.error.issues[0]?.message : undefined);
  const warnings = itemWarnings(input);
  const margin = marginPercent(input.purchasePrice, input.salePrice);
  // Sales staff never see or set purchase costs; the server keeps them unchanged.
  const showCosts = canSeeCosts(useData().role);

  const submit = async () => {
    setShowErrors(true);
    if (firstError) return;
    try {
      const saved = await save.mutateAsync(input);
      if (pick) setPicked("item", saved.id);
      if (item || pick) backOrReplace(router, `/item/${saved.id}`);
      else router.replace(`/item/${saved.id}`);
    } catch (e) {
      showError("Couldn't save", e);
    }
  };

  return (
    <Screen
      header={
        <Header
          close
          title={item ? "Edit item" : "New item"}
          subtitle={item?.name ?? "Goods or services you buy and sell"}
        />
      }
      footer={
        <FooterBar>
          <View style={{ flex: 1 }}>
            <Txt variant="small" num>
              {input.salePrice
                ? `${formatINR(input.salePrice)} / ${unit}${
                    !gst.regular
                      ? ""
                      : taxType === "taxable"
                        ? ` + ${gstRate}% GST`
                        : ` · ${taxTypeLabel(taxType)}`
                  }`
                : "Enter a sale price"}
            </Txt>
            <Txt
              variant="caption"
              tone={showErrors && firstError ? "give" : "body"}
              numberOfLines={2}
            >
              {showErrors && firstError
                ? firstError
                : margin !== null
                  ? `Margin ${margin}%`
                  : " "}
            </Txt>
          </View>
          <Button
            write
            label={item ? "Save changes" : "Save item"}
            variant="primary"
            onPress={submit}
            loading={save.isPending}
          />
        </FooterBar>
      }
    >
      <View style={{ gap: space.sm }}>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Chip
            label="Goods"
            selected={!service}
            onPress={() => (used ? undefined : setService(false))}
          />
          <Chip
            label="Service"
            selected={service}
            onPress={() => (used ? undefined : setService(true))}
          />
        </View>
        <Txt variant="caption" tone="body">
          {used
            ? "Locked: this item is already on bills."
            : service
              ? "Services (repairs, labour, fees) keep no stock and use a SAC code."
              : "Goods keep stock, bought and sold oldest first."}
        </Txt>
      </View>
      <TextField
        label="Item name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Tata Tea Gold 500 g"
        error={err("name")}
      />
      <View style={{ flexDirection: "row", gap: space.md }}>
        <TextField
          label="Code"
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          placeholder={name.trim() ? suggestedCode : "Auto from name"}
          mono
          error={err("code")}
        />
        {gst.on ? (
          <TextField
            label={
              taxType === "nongst" || !gst.regular
                ? `${service ? "SAC" : "HSN"} (optional)`
                : service
                  ? "SAC code"
                  : "HSN code"
            }
            value={hsn}
            onChangeText={(t) => setHsn(digitsOnly(t).slice(0, 8))}
            keyboardType="number-pad"
            placeholder={
              taxType === "nongst"
                ? "Not needed"
                : service
                  ? "99xxxx"
                  : "4–8 digits"
            }
            mono
            error={err("hsn")}
          />
        ) : null}
      </View>

      {barcodesOn ? (
        <View
          style={{
            flexDirection: "row",
            gap: space.sm,
            alignItems: "flex-end",
          }}
        >
          <View style={{ flex: 1 }}>
            <TextField
              label="Barcode"
              value={barcode}
              onChangeText={setBarcode}
              placeholder="Scan, type, or generate"
              autoCapitalize="none"
              mono
              error={err("barcode")}
            />
          </View>
          <ScanButton onScan={setBarcode} />
          <Button
            label="Generate"
            size="sm"
            onPress={() =>
              setBarcode(nextInternalBarcode(others.map((o) => o.barcode)))
            }
          />
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Txt variant="label" tone="charcoal">
          Category
        </Txt>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {[...groups, NEW_GROUP].map((g) => (
            <Chip
              key={g}
              label={g}
              selected={g === NEW_GROUP ? newGroup : !newGroup && group === g}
              onPress={() => {
                if (g === NEW_GROUP) {
                  setNewGroup(true);
                  setGroup("");
                } else {
                  setNewGroup(false);
                  setGroup(g);
                }
              }}
            />
          ))}
        </View>
        {newGroup ? (
          <TextField
            label="New category name"
            value={group}
            onChangeText={setGroup}
            placeholder="e.g. Snacks"
          />
        ) : null}
      </View>

      {gst.on ? (
        <Card style={{ gap: space.sm }}>
          {gst.composition ? (
            <Txt variant="caption" tone="body">
              Composition firm: you don't charge GST to customers. The rate
              below is what your supplier charges you; it becomes part of your
              cost.
            </Txt>
          ) : null}
          <Checkbox
            label="GST applies to this item"
            checked={gstOn}
            onChange={(on) =>
              setTaxType(on ? (gstRate ? "taxable" : "nil") : "exempt")
            }
          />
          {gstOn ? (
            <>
              <Txt variant="label" tone="charcoal">
                GST slab
              </Txt>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: space.sm,
                }}
              >
                <Chip
                  label="0% (nil-rated)"
                  selected={taxType === "nil"}
                  onPress={() => setTaxType("nil")}
                />
                {RATES.map((r) => (
                  <Chip
                    key={r}
                    label={`${r}%`}
                    selected={taxType === "taxable" && gstRate === r}
                    onPress={() => {
                      setTaxType("taxable");
                      setGstRate(r);
                    }}
                  />
                ))}
              </View>
            </>
          ) : (
            <>
              <Txt variant="label" tone="charcoal">
                Why no GST?
              </Txt>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: space.sm,
                }}
              >
                {TAX_TYPES.filter(
                  (t) => t.value === "exempt" || t.value === "nongst",
                ).map((t) => (
                  <Chip
                    key={t.value}
                    label={t.label}
                    selected={taxType === t.value}
                    onPress={() => setTaxType(t.value)}
                  />
                ))}
              </View>
            </>
          )}
          <Txt variant="caption" tone="body">
            {TAX_TYPES.find((t) => t.value === taxType)?.note}
          </Txt>
          {err("gstRate") ? (
            <Txt variant="caption" tone="give">
              {err("gstRate")}
            </Txt>
          ) : null}
        </Card>
      ) : null}

      <Card style={{ gap: space.md }}>
        <View style={{ flexDirection: "row", alignItems: "baseline" }}>
          <Txt variant="bodyStrong" style={{ flex: 1 }}>
            Unit
          </Txt>
          <Txt
            variant="small"
            tone="body"
            accessibilityRole="link"
            onPress={() => router.push("/settings/units")}
          >
            Manage units
          </Txt>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          {unitNames.map((u) => (
            <Chip
              key={u}
              label={u}
              selected={unit === u}
              onPress={() => (used ? undefined : setUnit(u))}
            />
          ))}
          {used ? null : (
            <Chip label="+ New unit" onPress={() => setAddingUnit("main")} />
          )}
        </View>
        {used ? (
          <Txt variant="caption" tone="body">
            Locked: this item is already on bills, so its unit can't change.
          </Txt>
        ) : null}
        <View
          style={{ flexDirection: "row", alignItems: "center", gap: space.md }}
        >
          <View style={{ flex: 1 }}>
            <Txt variant="bodyStrong">Also sold in a bigger unit</Txt>
            <Txt variant="caption" tone="body">
              e.g. 1 Box = 12 {unit}. Stock still counts in {unit}.
            </Txt>
          </View>
          <Switch
            value={hasAlt}
            onValueChange={(on) => {
              setHasAlt(on);
              if (on && (!altName || altName === unit))
                setAltName(altChoices[0] ?? "");
            }}
            accessibilityLabel="Second unit"
            trackColor={{ true: colors.ink, false: colors.hairlineStrong }}
            thumbColor={colors.canvas}
            {...({ activeThumbColor: colors.canvas } as object)}
          />
        </View>
        {hasAlt ? (
          <View style={{ gap: space.sm }}>
            <Txt variant="label" tone="charcoal">
              Second unit
            </Txt>
            <View
              style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}
            >
              {altChoices.map((u) => (
                <Chip
                  key={u}
                  label={u}
                  selected={altName === u}
                  onPress={() => setAltName(u)}
                />
              ))}
              <Chip label="+ New unit" onPress={() => setAddingUnit("alt")} />
            </View>
            <View style={{ flexDirection: "row" }}>
              <TextField
                label={`${unit} in 1 ${altName || "unit"}`}
                value={altFactor}
                onChangeText={(t) => setAltFactor(digitsOnly(t).slice(0, 4))}
                keyboardType="number-pad"
              />
            </View>
            {err("altUnit") ? (
              <Txt variant="caption" tone="give">
                {err("altUnit")}
              </Txt>
            ) : null}
          </View>
        ) : null}
      </Card>

      <Card style={{ gap: space.md }}>
        <Txt variant="bodyStrong">
          Prices per {unit}
          {gst.regular ? " (before GST)" : ""}
        </Txt>
        <View style={{ flexDirection: "row", gap: space.md }}>
          {showCosts ? (
            <AmountField
              label="Purchase ₹"
              value={purchaseText}
              onChangeText={setPurchaseText}
              error={err("purchasePrice")}
            />
          ) : null}
          <AmountField
            label="Sale ₹"
            value={saleText}
            onChangeText={setSaleText}
            error={err("salePrice")}
          />
        </View>
        <View style={{ flexDirection: "row", gap: space.md }}>
          <AmountField
            label="MRP ₹ (optional)"
            value={mrpText}
            onChangeText={setMrpText}
            error={err("mrp")}
          />
          <View
            style={{ flex: 1, justifyContent: "flex-end", paddingBottom: 12 }}
          >
            {showCosts && margin !== null ? (
              <Txt variant="small" tone={margin < 0 ? "give" : "body"} num>
                {formatINR(input.salePrice - input.purchasePrice)} per {unit} ·{" "}
                {margin}%
              </Txt>
            ) : null}
          </View>
        </View>
      </Card>

      <View style={{ gap: space.sm }}>
        <TextField
          label="Tags (optional, comma separated)"
          value={tagsText}
          onChangeText={setTagsText}
          placeholder="e.g. Fast moving, Diwali"
          error={err("tags")}
        />
        <Checkbox
          label="Not for sale"
          note="Hidden when adding items to a sale; can still be bought."
          checked={notForSale}
          onChange={setNotForSale}
        />
      </View>

      {service ? null : (
        <Card style={{ gap: space.md }}>
          <Txt variant="bodyStrong">Stock</Txt>
          {!showCosts ? (
            <Txt variant="caption" tone="body">
              Opening stock and its cost are entered by the owner or accountant.
            </Txt>
          ) : null}
          {showCosts && !used && !item?.openingLots ? (
            <Checkbox
              label="Separate opening stock lots"
              checked={separateLots}
              onChange={setSeparateLots}
            />
          ) : null}
          {!showCosts ? null : separateLots ? (
            <OpeningLotsEditor
              rows={openingLots}
              onChange={setOpeningLots}
              disabled={used}
            />
          ) : (
            <>
              {!item ? (
                <BookScopeField
                  value={openingBookScope}
                  onChange={setOpeningBookScope}
                />
              ) : null}
              <AmountField
                label="Opening cost per unit"
                value={openingCost}
                onChangeText={setOpeningCost}
                editable={!used}
              />
            </>
          )}
          <View style={{ flexDirection: "row", gap: space.md }}>
            {showCosts ? (
              <TextField
                label={`Opening stock (${unit})`}
                editable={!used && !separateLots}
                value={separateLots ? String(input.openingStock) : opening}
                onChangeText={(t) => setOpening(digitsOnly(t))}
                keyboardType="number-pad"
                placeholder="0"
                error={err("openingStock")}
              />
            ) : null}
          </View>
          <View style={{ flexDirection: "row", gap: space.md }}>
            <TextField
              label={`Minimum (${unit})`}
              value={reorder}
              onChangeText={(t) => setReorder(digitsOnly(t))}
              keyboardType="number-pad"
              placeholder="0"
              error={err("reorderLevel")}
            />
            <TextField
              label={`Maximum (${unit})`}
              value={maxText}
              onChangeText={(t) => setMaxText(digitsOnly(t))}
              keyboardType="number-pad"
              placeholder="No limit"
              error={err("maxStock")}
            />
          </View>
          <Txt variant="caption" tone="body">
            Below the minimum the item shows as low stock; above the maximum, as
            over-stocked.
          </Txt>
          {serialsOn ? (
            <Checkbox
              label="Track serial / IMEI numbers"
              note="Each unit gets its own number on purchases; sales and returns pick them."
              checked={trackSerials}
              onChange={setTrackSerials}
            />
          ) : null}
          {godownsOn ? (
            <View style={{ gap: space.sm }}>
              <Txt variant="label" tone="charcoal">
                Minimum in each godown
              </Txt>
              {godownChoices(godowns.data).map((g) => (
                <TextField
                  key={g.id}
                  label={`${g.name} (${unit})`}
                  value={levels[g.id] ?? ""}
                  onChangeText={(t) =>
                    setLevels((all) => ({ ...all, [g.id]: digitsOnly(t) }))
                  }
                  keyboardType="number-pad"
                  placeholder="None"
                />
              ))}
              <Txt variant="caption" tone="body">
                Godown stock shows the item as low in a godown below its minimum
                there.
              </Txt>
            </View>
          ) : null}
          {item && used ? (
            <Txt variant="caption" tone="body">
              Opening stock is locked because this item has entries.
            </Txt>
          ) : null}
        </Card>
      )}

      {fieldsFor(customDefs, "item").length ||
      Object.keys(customValues).length ? (
        <Card style={{ gap: space.md }}>
          <Txt variant="bodyStrong">More details</Txt>
          <CustomFieldInputs
            defs={customDefs}
            entity="item"
            values={customValues}
            onChange={setCustomValues}
          />
        </Card>
      ) : null}

      {warnings.map((w) => (
        <Notice key={w} text={w} />
      ))}
      <AddUnitSheet
        visible={addingUnit !== null}
        onClose={() => setAddingUnit(null)}
        onAdded={(u) =>
          addingUnit === "alt" ? setAltName(u.name) : setUnit(u.name)
        }
      />
    </Screen>
  );
}

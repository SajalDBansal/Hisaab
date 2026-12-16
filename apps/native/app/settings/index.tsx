import { router, type Href } from "expo-router";
import { View } from "react-native";
import { can, roleInfo } from "@repo/core";
import {
  Avatar,
  Badge,
  Card,
  Header,
  ListRow,
  QueryView,
  Screen,
  Txt,
  type IconName,
} from "@/components";
import { APP_NAME } from "@/data/labels";
import { useData } from "@/data/DataProvider";

import { useFeatures, useFirm, useTeam } from "@/data/queries";
import type { FeatureKey } from "@repo/core";
import { space } from "@/theme";

interface Row {
  title: string;
  note: string;
  icon: IconName;
  href: Href;
  /** Hidden unless the current user has this permission. */
  needs?: "settings" | "team" | "reports" | "accounts";
  ownerOnly?: boolean;
  /** Shown only while this optional module is on (doc 37, Phase 3). */
  feature?: FeatureKey;
}

const SECTIONS: { title: string; rows: Row[] }[] = [
  {
    title: "You",
    rows: [
      {
        title: "Account and devices",
        note: "Email, mobile, who is logged in where",
        icon: "user",
        href: "/settings/account",
      },
      {
        title: "App lock",
        note: "PIN for this phone",
        icon: "lock",
        href: "/settings/pin",
      },
    ],
  },
  {
    title: "Business",
    rows: [
      {
        title: "Business associates",
        note: "Delivery profiles, commissions and payouts",
        icon: "users",
        href: "/associates",
        needs: "accounts",
      },
      {
        title: "Settlements",
        note: "Advances, refunds and corrections",
        icon: "repeat",
        href: "/settlements",
        needs: "reports",
      },
      {
        title: "Inventory adjustments",
        note: "Counts, losses and landed costs",
        icon: "package",
        href: "/inventory",
        needs: "reports",
      },
      {
        title: "Book controls",
        note: "Opening balances, period close and reopening history",
        icon: "lock",
        href: "/settings/books",
        needs: "settings",
      },
      {
        title: "Download reports",
        note: "Financial statements, books and ledgers",
        icon: "download",
        href: "/settings/reports",
        needs: "reports",
      },
      {
        title: "Export to Tally",
        note: "Masters and vouchers as a Tally XML file",
        icon: "share",
        href: "/settings/tally",
        needs: "accounts",
      },
      {
        title: "Customise dashboard",
        note: "Choose and order the cards on Home",
        icon: "sliders",
        href: "/settings/dashboard",
        needs: "reports",
      },
      {
        title: "Cash forecast",
        note: "Expected collections and payments",
        icon: "trending-up",
        href: "/reports/cash-forecast",
        needs: "reports",
      },
      {
        title: "Loan register",
        note: "Loan terms, schedules and repayment journals",
        icon: "briefcase",
        href: "/loans",
        needs: "reports",
      },
      {
        title: "Bulk entries",
        note: "Import sales, receipts, payments and journals from CSV or Excel, or type many at once",
        icon: "grid",
        href: "/bulk",
      },
      {
        title: "Import records",
        note: "Masters, opening bills, balances and stock",
        icon: "upload",
        href: "/settings/imports",
        needs: "settings",
      },
      {
        title: "Pending uploads",
        note: "Saved attachment retries on this device",
        icon: "upload-cloud",
        href: "/settings/pending-uploads",
      },
      {
        title: "Documents",
        note: "Bills, challans, receipts and supporting files",
        icon: "folder",
        href: "/documents",
      },
      {
        title: "Firm profile",
        note: "Name, address, GSTIN, PAN",
        icon: "briefcase",
        href: "/settings/firm",
        needs: "settings",
      },
      {
        title: "Units",
        note: "Nos, Kg, Box … switch on, off or add your own",
        icon: "box",
        href: "/settings/units",
        needs: "settings",
      },
      {
        title: "Edit log",
        note: "Every entry created, changed or cancelled",
        icon: "clock",
        href: "/audit",
        needs: "reports",
      },
      {
        title: "Roles",
        note: "Who can see and change what",
        icon: "shield",
        href: "/settings/roles",
        needs: "team",
      },
      {
        title: "Custom fields",
        note: "Your own fields on parties, items and bills",
        icon: "list",
        href: "/settings/custom-fields",
        needs: "settings",
      },
      {
        title: "Cancelled entries",
        note: "Restore an entry cancelled by mistake",
        icon: "rotate-ccw",
        href: "/settings/cancelled",
        needs: "team",
      },
      {
        title: "Recurring entries",
        note: "Drafts made on a schedule, like rent",
        icon: "repeat",
        href: "/settings/recurring",
      },
      {
        title: "Entries to review",
        note: "Recurring drafts and entries waiting for approval",
        icon: "inbox",
        href: "/entries",
      },
      {
        title: "Approvals",
        note: "Which entries need the owner's approval",
        icon: "check-square",
        href: "/settings/approvals",
        needs: "team",
      },
      {
        title: "Salespersons",
        note: "Who sold it: on bills, orders and reports",
        icon: "users",
        href: "/settings/salespersons",
        needs: "settings",
      },
      {
        title: "Price lists",
        note: "Sale and purchase rates by customer or supplier",
        icon: "tag",
        href: "/settings/price-lists",
        needs: "settings",
      },
      {
        title: "Credit control",
        note: "What overdue bills do to a new sale",
        icon: "alert-octagon",
        href: "/settings/credit",
        needs: "settings",
      },
      {
        title: "Charges on bills",
        note: "Packing, insurance, loading: GST and ledger",
        icon: "package",
        href: "/settings/charges",
        needs: "settings",
      },
      {
        title: "TDS and TCS",
        note: "Sections, rates and limits for TDS and TCS",
        icon: "percent",
        href: "/settings/tax-sections",
        needs: "settings",
      },
      {
        title: "Features",
        note: "Switch on godowns, serial numbers, manufacturing, payroll…",
        icon: "toggle-right",
        href: "/settings/features",
        needs: "settings",
      },
      {
        title: "Godowns",
        note: "Places your stock is kept; transfers between them",
        icon: "home",
        href: "/settings/godowns",
        needs: "settings",
        feature: "godowns",
      },
      {
        title: "Stock control",
        note: "Minimum stock on new sales; whether challans move stock",
        icon: "package",
        href: "/settings/stock",
        needs: "settings",
      },
      {
        title: "Invoice and numbering",
        note: "Print format, terms, bank details, prefixes",
        icon: "file-text",
        href: "/settings/invoice",
        needs: "settings",
      },
      {
        title: "Digital signature",
        note: "Sign bill PDFs with your DSC; certificate expiry",
        icon: "shield",
        href: "/settings/dsc",
        needs: "settings",
      },
    ],
  },
  {
    title: "People",
    rows: [
      {
        title: "Team and roles",
        note: "Who can see and do what",
        icon: "users",
        href: "/settings/team",
      },
    ],
  },
  {
    title: "App",
    rows: [
      {
        title: "Offline books",
        note: "Downloaded books and pending entries",
        icon: "database",
        href: "/settings/offline-books",
      },
      {
        title: "Email",
        note: "Send bills and statements from your mailbox",
        icon: "mail",
        href: "/settings/email",
        needs: "settings",
      },
      {
        title: "Reminders",
        note: "Email and WhatsApp payment reminders",
        icon: "bell",
        href: "/settings/reminders",
      },
      {
        title: "Backup and sync",
        note: "Backup file, restore, cloud sync",
        icon: "cloud",
        href: "/settings/backup",
        ownerOnly: true,
      },
    ],
  },
];

export default function SettingsScreen() {
  const { role } = useData();
  const features = useFeatures();
  const firm = useFirm();
  const team = useTeam();
  const me = team.data?.members.find((m) => m.id === team.data?.currentUserId);

  return (
    <Screen
      header={<Header title={"Settings"} subtitle={firm.data?.name ?? ""} />}
    >
      <QueryView query={firm}>
        {(f) => (
          <Card
            onPress={
              role && can(role, "settings")
                ? () => router.push("/settings/firm")
                : undefined
            }
            style={{ gap: space.sm }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: space.md,
              }}
            >
              <Avatar name={f.name} size={48} />
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong" style={{ fontWeight: "600" }}>
                  {f.name}
                </Txt>
                <Txt variant="small" tone="body">
                  {[f.address, f.city].filter(Boolean).join(", ")}
                </Txt>
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
              {f.gstin ? <Badge label={`GSTIN ${f.gstin}`} /> : null}
              <Badge label={`FY ${f.fyLabel}`} />
              {me ? (
                <Badge label={`You: ${roleInfo(me.role).label}`} tone="ink" />
              ) : null}
            </View>
          </Card>
        )}
      </QueryView>

      {SECTIONS.map((s) => {
        const rows = s.rows.filter(
          (r) =>
            (!r.feature || !!features.data?.features[r.feature]) &&
            (!r.ownerOnly || role === "owner") &&
            (!r.needs || (!!role && can(role, r.needs))),
        );
        if (rows.length === 0) return null;
        return (
          <View key={s.title}>
            <Txt variant="heading" style={{ marginBottom: space.xs }}>
              {s.title}
            </Txt>
            {rows.map((r, i) => (
              <ListRow
                key={r.title}
                left={<Avatar icon={r.icon} />}
                title={r.title}
                subtitle={r.note}
                chevron
                onPress={() => router.push(r.href)}
                last={i === rows.length - 1}
              />
            ))}
          </View>
        );
      })}

      <Txt variant="caption" tone="body" center>
        {APP_NAME} 0.1.0
      </Txt>
    </Screen>
  );
}

import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { today, type Employee } from "@repo/core";
import {
  Button,
  Checkbox,
  DateField,
  Header,
  QueryView,
  Screen,
  TextField,
  showError,
} from "@/components";
import { useEmployees, useSaveEmployee } from "@/data/payrollHooks";
import {
  fromRows,
  PayHeadsField,
  toRows,
  type HeadRow,
} from "@/forms/PayHeadsField";
import { space } from "@/theme";

/** Add or change an employee and their monthly salary structure (doc 37, T48). */
export default function EmployeeScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const employees = useEmployees();
  return (
    <Screen
      header={
        <Header
          title={id ? "Edit employee" : "New employee"}
          subtitle="Details and monthly salary"
        />
      }
    >
      <QueryView query={employees}>
        {(rows) => (
          <EmployeeForm
            key={id ?? "new"}
            original={rows.find((e) => e.id === id)}
          />
        )}
      </QueryView>
    </Screen>
  );
}

function EmployeeForm({ original }: { original?: Employee }) {
  const [form, setForm] = useState({
    name: original?.name ?? "",
    code: original?.code ?? "",
    designation: original?.designation ?? "",
    phone: original?.phone ?? "",
    pan: original?.pan ?? "",
    bankName: original?.bankName ?? "",
    bankAccount: original?.bankAccount ?? "",
    ifsc: original?.ifsc ?? "",
  });
  const [joiningDate, setJoining] = useState(original?.joiningDate ?? today());
  const [left, setLeft] = useState(!!original?.leavingDate);
  const [leavingDate, setLeaving] = useState(original?.leavingDate ?? today());
  const [active, setActive] = useState(original?.active ?? true);
  const [earnings, setEarnings] = useState<HeadRow[]>(
    original
      ? toRows(original.earnings)
      : [
          { head: "Basic", amount: "" },
          { head: "HRA", amount: "" },
        ],
  );
  const [deductions, setDeductions] = useState<HeadRow[]>(
    toRows(original?.deductions),
  );
  const save = useSaveEmployee();
  const field = (key: keyof typeof form, label: string, max: number) => (
    <TextField
      label={label}
      value={form[key]}
      onChangeText={(v) => setForm((f) => ({ ...f, [key]: v }))}
      maxLength={max}
    />
  );
  const submit = async () => {
    try {
      const opt = (v: string) => v.trim() || undefined;
      await save.mutateAsync({
        input: {
          name: form.name.trim(),
          code: opt(form.code),
          designation: opt(form.designation),
          phone: opt(form.phone),
          pan: opt(form.pan),
          bankName: opt(form.bankName),
          bankAccount: opt(form.bankAccount),
          ifsc: opt(form.ifsc),
          joiningDate,
          leavingDate: left ? leavingDate : undefined,
          active,
          earnings: fromRows(earnings),
          deductions: fromRows(deductions),
        },
        id: original?.id,
        version: original?.version,
      });
      if (router.canGoBack()) router.back();
      else router.replace("/payroll");
    } catch (error) {
      showError("Couldn't save the employee", error);
    }
  };
  return (
    <View style={{ gap: space.md }}>
      {field("name", "Name", 100)}
      {field("code", "Employee code (optional)", 20)}
      {field("designation", "Designation (optional)", 60)}
      {field("phone", "Phone (optional)", 20)}
      {field("pan", "PAN (optional)", 10)}
      <DateField
        label="Joining date"
        value={joiningDate}
        onChange={setJoining}
      />
      <Checkbox label="Has left" checked={left} onChange={setLeft} />
      {left ? (
        <DateField
          label="Leaving date"
          value={leavingDate}
          onChange={setLeaving}
          min={joiningDate}
        />
      ) : null}
      <Checkbox
        label="Active"
        note="Switched off without a leaving date: left out of new salary runs."
        checked={active}
        onChange={setActive}
      />
      <PayHeadsField
        title="Monthly earnings (paid by days worked)"
        rows={earnings}
        onChange={setEarnings}
        placeholder="Basic, HRA, Allowance"
      />
      <PayHeadsField
        title="Fixed monthly deductions"
        rows={deductions}
        onChange={setDeductions}
        deductions
        placeholder="Advance recovery, TDS"
      />
      {field("bankName", "Bank (optional)", 60)}
      {field("bankAccount", "Account number (optional)", 30)}
      {field("ifsc", "IFSC (optional)", 11)}
      <Button
        write
        label="Save"
        icon="check"
        variant="primary"
        loading={save.isPending}
        onPress={() => void submit()}
      />
    </View>
  );
}

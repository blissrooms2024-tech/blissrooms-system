"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import Pill from "@/components/Pill";
import { CARD, PageNote, PageTitle, PillSwitch } from "@/components/PageUI";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import {
  MEMBER_KIND_LABELS,
  MISSING_LABELS,
  REPAIR_SCOPES,
  cleanCarPlate,
  cleanCarPlates,
  missingInfo,
  waNumber,
  type MemberKind,
} from "@/lib/technicians";

/** 维修工名单 (docs/RULES.md 第 25 条): 内部 + 外包 Contractor → 分包商 / 工人. */

type Person = {
  phone: string | null;
  icOrPassport: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
  carPlates: string[];
  jobCount: number;
};
type Internal = Person & { id: string; userCode: string; name: string; email: string; status: string; repairScope: string[] };
type Member = Person & { memberCode: string; kind: MemberKind; name: string; scope: string[]; notes: string | null; active: boolean };
type Contractor = Person & {
  contractorCode: string;
  name: string;
  contactName: string | null;
  scope: string[];
  notes: string | null;
  active: boolean;
  members: Member[];
};
type Staff = { id: string; name: string; email: string };
type Tab = "outsourced" | "internal";

/** What the form edits — one shape for all three kinds of person. */
type Form = {
  name: string;
  contactName: string;
  kind: MemberKind;
  phone: string;
  icOrPassport: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  scope: string[];
  carPlates: string[];
  notes: string;
};
type Editing =
  | { mode: "contractor"; code?: string }
  | { mode: "member"; contractorCode: string; contractorName: string; code?: string }
  | { mode: "internal"; userId: string; name: string };

const EMPTY: Form = {
  name: "",
  contactName: "",
  kind: "WORKER",
  phone: "",
  icOrPassport: "",
  bankName: "",
  bankAccountName: "",
  bankAccountNumber: "",
  scope: [],
  carPlates: [],
  notes: "",
};

/** Malaysian banks, offered as suggestions — anything else can still be typed. */
const BANKS = [
  "Maybank",
  "CIMB Bank",
  "Public Bank",
  "RHB Bank",
  "Hong Leong Bank",
  "AmBank",
  "Bank Islam",
  "Bank Rakyat",
  "BSN",
  "Alliance Bank",
  "Affin Bank",
  "OCBC Bank",
  "UOB Bank",
  "HSBC Bank",
  "Standard Chartered",
  "Agrobank",
  "Bank Muamalat",
  "GXBank",
  "Touch 'n Go eWallet",
];

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => null);
  if (!res) return { success: false, message: "网络连接失败，请再试" };
  return (await res.json().catch(() => ({ success: false, message: "系统出错，请稍后再试" }))) as { success: boolean; message: string };
}

export default function TechniciansClient() {
  const toast = useToast();
  const { t } = useLanguage();
  const [tab, setTab] = useState<Tab>("outsourced");
  const [internal, setInternal] = useState<Internal[] | null>(null);
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addUserId, setAddUserId] = useState("");
  const [confirm, setConfirm] = useState<{ title: string; message: string; url: string; method: string; body?: unknown; danger?: boolean } | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/technicians");
      const data = await res.json();
      if (!data.success) {
        setError(data.message);
        return;
      }
      setInternal(data.internal);
      setContractors(data.contractors);
      setStaff(data.staff);
    } catch {
      setError(t("出错，请稍后再试", "Something went wrong — please try again later"));
    }
  }, [t]);

  useEffect(() => {
    // setState happens after the fetch's await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Every 负责什么 in use, for the filter.
  const allScopes = useMemo(() => {
    const s = new Set<string>(REPAIR_SCOPES);
    for (const c of contractors) {
      c.scope.forEach((x) => s.add(x));
      c.members.forEach((m) => m.scope.forEach((x) => s.add(x)));
    }
    (internal ?? []).forEach((u) => u.repairScope.forEach((x) => s.add(x)));
    return Array.from(s);
  }, [contractors, internal]);

  const needle = q.trim().toLowerCase();
  // 车牌 are saved as WRF8100, so "wrf 8100" / "WRF-8100" in the box still finds them.
  const plateNeedle = cleanCarPlate(q);
  const hit = (texts: (string | null | undefined)[], scope: string[], plates: string[] = []) =>
    (!scopeFilter || scope.includes(scopeFilter)) &&
    (!needle ||
      texts.some((x) => (x ?? "").toLowerCase().includes(needle)) ||
      scope.some((x) => x.toLowerCase().includes(needle)) ||
      (!!plateNeedle && plates.some((p) => p.includes(plateNeedle))));

  const shownContractors = contractors
    .filter((c) => showInactive || c.active)
    .map((c) => {
      const members = c.members.filter((m) => showInactive || m.active);
      const selfHit = hit([c.name, c.contactName, c.phone, c.contractorCode], c.scope, c.carPlates);
      const memberHits = members.filter((m) => hit([m.name, m.phone, m.memberCode], m.scope, m.carPlates));
      return { c, members: selfHit ? members : memberHits, show: selfHit || memberHits.length > 0, forced: !selfHit && memberHits.length > 0 };
    })
    .filter((x) => x.show);
  const shownInternal = (internal ?? []).filter((u) => (showInactive || u.status === "ACTIVE") && hit([u.name, u.phone, u.email], u.repairScope, u.carPlates));

  function startContractor(c?: Contractor) {
    setForm(
      c
        ? { ...EMPTY, name: c.name, contactName: c.contactName ?? "", phone: c.phone ?? "", icOrPassport: c.icOrPassport ?? "", bankName: c.bankName ?? "", bankAccountName: c.bankAccountName ?? "", bankAccountNumber: c.bankAccountNumber ?? "", scope: c.scope, carPlates: c.carPlates ?? [], notes: c.notes ?? "" }
        : EMPTY
    );
    setEditing({ mode: "contractor", code: c?.contractorCode });
  }
  function startMember(c: Contractor, m?: Member) {
    setForm(
      m
        ? { ...EMPTY, name: m.name, kind: m.kind, phone: m.phone ?? "", icOrPassport: m.icOrPassport ?? "", bankName: m.bankName ?? "", bankAccountName: m.bankAccountName ?? "", bankAccountNumber: m.bankAccountNumber ?? "", scope: m.scope, carPlates: m.carPlates ?? [], notes: m.notes ?? "" }
        : { ...EMPTY, scope: c.scope }
    );
    setEditing({ mode: "member", contractorCode: c.contractorCode, contractorName: c.name, code: m?.memberCode });
  }
  function startInternal(u: Internal) {
    setForm({ ...EMPTY, name: u.name, phone: u.phone ?? "", icOrPassport: u.icOrPassport ?? "", bankName: u.bankName ?? "", bankAccountName: u.bankAccountName ?? "", bankAccountNumber: u.bankAccountNumber ?? "", scope: u.repairScope, carPlates: u.carPlates ?? [] });
    setEditing({ mode: "internal", userId: u.id, name: u.name });
  }

  async function save() {
    if (!editing) return;
    if (editing.mode !== "internal" && !form.name.trim()) {
      toast.warning(t("请填名字", "Please enter a name"));
      return;
    }
    const person = {
      phone: form.phone,
      bankName: form.bankName,
      bankAccountName: form.bankAccountName,
      bankAccountNumber: form.bankAccountNumber,
      scope: form.scope,
      carPlates: cleanCarPlates(form.carPlates),
    };
    let url = "";
    let method = "POST";
    let body: Record<string, unknown> = {};
    if (editing.mode === "contractor") {
      url = editing.code ? `/api/technicians/contractors/${editing.code}` : "/api/technicians/contractors";
      method = editing.code ? "PATCH" : "POST";
      body = { ...person, name: form.name, contactName: form.contactName, icOrPassport: form.icOrPassport, notes: form.notes };
    } else if (editing.mode === "member") {
      url = editing.code ? `/api/technicians/members/${editing.code}` : `/api/technicians/contractors/${editing.contractorCode}/members`;
      method = editing.code ? "PATCH" : "POST";
      body = { ...person, name: form.name, kind: form.kind, icOrPassport: form.icOrPassport, notes: form.notes };
    } else {
      url = `/api/technicians/internal/${editing.userId}`;
      method = "PATCH";
      body = { ...person, ic: form.icOrPassport };
    }
    setSaving(true);
    const data = await send(url, method, body);
    setSaving(false);
    if (!data.success) {
      toast.danger(data.message);
      return;
    }
    toast.success(data.message);
    if (editing.mode === "member") setOpen((o) => ({ ...o, [editing.contractorCode]: true }));
    setEditing(null);
    load();
  }

  async function addInternal() {
    if (!addUserId) {
      toast.warning(t("请选一个员工", "Please select a staff member"));
      return;
    }
    setSaving(true);
    const data = await send("/api/technicians/internal", "POST", { userId: addUserId });
    setSaving(false);
    if (!data.success) {
      toast.danger(data.message);
      return;
    }
    toast.success(data.message);
    setAdding(false);
    setAddUserId("");
    load();
  }

  async function runConfirm() {
    if (!confirm) return;
    const data = await send(confirm.url, confirm.method, confirm.body);
    if (data.success) toast.success(data.message);
    else toast.danger(data.message);
    setConfirm(null);
    load();
  }

  async function toggleActive(url: string, active: boolean) {
    const data = await send(url, "PATCH", { active });
    if (data.success) toast.success(data.message);
    else toast.danger(data.message);
    load();
  }

  if (error) return <PageNote tone="error">{error}</PageNote>;
  if (!internal) return <PageNote>{t("载入中...", "Loading...")}</PageNote>;

  const activeContractors = contractors.filter((c) => c.active);
  const total = internal.filter((u) => u.status === "ACTIVE").length + activeContractors.reduce((n, c) => n + 1 + c.members.filter((m) => m.active).length, 0);

  return (
    <div className="space-y-4">
      <PageTitle
        title={t("维修工名单", "Repair Workers")}
        count={total}
        subtitle={t("内部员工，和外包 Contractor（下面的分包商 / 工人）。报修「指派」从这里选。", "In-house staff, and outsourced contractors with their subcontractors / workers. Pick from here when assigning a repair.")}
        action={
          tab === "outsourced" ? (
            <button onClick={() => startContractor()} className="btn-primary text-sm">
              + {t("加 Contractor", "Add contractor")}
            </button>
          ) : (
            <button onClick={() => setAdding(true)} className="btn-primary text-sm">
              + {t("加内部", "Add in-house")}
            </button>
          )
        }
      />

      <PillSwitch<Tab>
        items={[
          { key: "outsourced", label: `${t("外包", "Outsourced")} ${activeContractors.length}` },
          { key: "internal", label: `${t("内部", "In-house")} ${internal.filter((u) => u.status === "ACTIVE").length}` },
        ]}
        value={tab}
        onChange={setTab}
      />

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("搜名字 / 电话 / 车牌 / 负责什么", "Search name / phone / car plate / work")}
          className="input min-w-[180px] flex-1"
        />
        <select value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)} className="input w-auto min-w-[130px]">
          <option value="">{t("全部工种", "All work")}</option>
          {allScopes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-gray-600">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          {t("显示已停用", "Show inactive")}
        </label>
      </div>

      {tab === "outsourced" && (
        <div className="space-y-3">
          {shownContractors.length === 0 && (
            <PageNote>
              {contractors.length === 0
                ? t("还没有外包 Contractor。按「加 Contractor」开始。", "No contractors yet — tap “Add contractor”.")
                : t("没有符合的。", "Nothing matches.")}
            </PageNote>
          )}
          {shownContractors.map(({ c, members, forced }) => {
            const expanded = forced || !!open[c.contractorCode];
            const subs = c.members.filter((m) => m.kind === "SUBCONTRACTOR" && m.active).length;
            const workers = c.members.filter((m) => m.kind === "WORKER" && m.active).length;
            return (
              <div key={c.contractorCode} className={`${CARD} ${c.active ? "" : "opacity-60"}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[15px] font-semibold text-gray-900">{c.name}</span>
                      <span className="text-xs text-gray-400">{c.contractorCode}</span>
                      {!c.active && <Pill>{t("已停用", "Inactive")}</Pill>}
                      <MissingPill p={c} />
                    </div>
                    {c.contactName && <div className="text-xs text-gray-500">{t("联络人", "Contact")}：{c.contactName}</div>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <SmallBtn onClick={() => startContractor(c)}>{t("编辑", "Edit")}</SmallBtn>
                    <SmallBtn onClick={() => toggleActive(`/api/technicians/contractors/${c.contractorCode}`, !c.active)}>
                      {c.active ? t("停用", "Deactivate") : t("启用", "Activate")}
                    </SmallBtn>
                    <SmallBtn
                      danger
                      onClick={() =>
                        setConfirm({
                          title: t("删除 Contractor", "Delete contractor"),
                          message: t(
                            `删除 ${c.name} 和下面 ${c.members.length} 个人？以前的报修还是会留着名字。不再合作的话，用「停用」比较好。`,
                            `Delete ${c.name} and the ${c.members.length} people under it? Past repairs keep the name. If you just stopped working with them, “Deactivate” is better.`
                          ),
                          url: `/api/technicians/contractors/${c.contractorCode}`,
                          method: "DELETE",
                          danger: true,
                        })
                      }
                    >
                      {t("删除", "Delete")}
                    </SmallBtn>
                  </div>
                </div>
                <Details p={c} scope={c.scope} notes={c.notes} />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2.5">
                  <button
                    onClick={() => setOpen((o) => ({ ...o, [c.contractorCode]: !expanded }))}
                    className="text-sm font-medium text-brand"
                  >
                    {expanded ? "▾" : "▸"} {t(`分包商 ${subs} · 工人 ${workers}`, `${subs} subcontractors · ${workers} workers`)}
                  </button>
                  <SmallBtn onClick={() => startMember(c)}>+ {t("加分包商 / 工人", "Add subcontractor / worker")}</SmallBtn>
                </div>
                {expanded && (
                  <div className="mt-2 space-y-2">
                    {members.length === 0 && <div className="text-xs text-gray-400">{t("下面还没有人", "No one under this contractor yet")}</div>}
                    {members.map((m) => (
                      <div key={m.memberCode} className={`rounded-xl border border-gray-100 bg-gray-50/60 p-3 ${m.active ? "" : "opacity-60"}`}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Pill tone={m.kind === "SUBCONTRACTOR" ? "violet" : "blue"}>{t(MEMBER_KIND_LABELS[m.kind].zh, MEMBER_KIND_LABELS[m.kind].en)}</Pill>
                            <span className="text-sm font-semibold text-gray-900">{m.name}</span>
                            {!m.active && <Pill>{t("已停用", "Inactive")}</Pill>}
                            <MissingPill p={m} />
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <SmallBtn onClick={() => startMember(c, m)}>{t("编辑", "Edit")}</SmallBtn>
                            <SmallBtn onClick={() => toggleActive(`/api/technicians/members/${m.memberCode}`, !m.active)}>
                              {m.active ? t("停用", "Deactivate") : t("启用", "Activate")}
                            </SmallBtn>
                            <SmallBtn
                              danger
                              onClick={() =>
                                setConfirm({
                                  title: t("删除", "Delete"),
                                  message: t(`删除 ${m.name}？以前的报修还是会留着名字。`, `Delete ${m.name}? Past repairs keep the name.`),
                                  url: `/api/technicians/members/${m.memberCode}`,
                                  method: "DELETE",
                                  danger: true,
                                })
                              }
                            >
                              {t("删除", "Delete")}
                            </SmallBtn>
                          </div>
                        </div>
                        <Details p={m} scope={m.scope} notes={m.notes} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {tab === "internal" && (
        <div className="space-y-3">
          {shownInternal.length === 0 && (
            <PageNote>
              {internal.length === 0
                ? t("还没有内部维修工。按「加内部」选员工账号。", "No in-house workers yet — tap “Add in-house” to pick a staff account.")
                : t("没有符合的。", "Nothing matches.")}
            </PageNote>
          )}
          {shownInternal.map((u) => (
            <div key={u.id} className={`${CARD} ${u.status === "ACTIVE" ? "" : "opacity-60"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[15px] font-semibold text-gray-900">{u.name}</span>
                  <Pill tone="teal">{t("内部", "In-house")}</Pill>
                  {u.status !== "ACTIVE" && <Pill>{t("账号已停用", "Account disabled")}</Pill>}
                  <MissingPill p={u} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <SmallBtn onClick={() => startInternal(u)}>{t("编辑", "Edit")}</SmallBtn>
                  <SmallBtn
                    danger
                    onClick={() =>
                      setConfirm({
                        title: t("移出内部名单", "Remove from in-house"),
                        message: t(
                          `拿掉 ${u.name} 的 Worker 身份？账号、以前的报修和薪水都留着，只是报修「在职员工」不再列出他。`,
                          `Remove ${u.name}'s Worker identity? The account, past repairs and wages stay — they just won't be listed under in-house staff when assigning.`
                        ),
                        url: `/api/technicians/internal/${u.id}`,
                        method: "DELETE",
                      })
                    }
                  >
                    {t("移出", "Remove")}
                  </SmallBtn>
                </div>
              </div>
              <div className="text-xs text-gray-500">{u.email}</div>
              <Details p={u} scope={u.repairScope} />
            </div>
          ))}
          <p className="px-1 text-xs text-gray-400">
            {t("内部维修工 = 账号有 Worker 身份的人；资料跟「用户」页是同一份。", "In-house = accounts with the Worker identity; details are the same as on the Users page.")}{" "}
            <Link href="/users" className="text-brand underline">
              {t("去用户", "Users")}
            </Link>
          </p>
        </div>
      )}

      {editing && (
        <Sheet
          open
          tall
          onClose={() => setEditing(null)}
          title={
            editing.mode === "contractor"
              ? editing.code
                ? t("编辑 Contractor", "Edit contractor")
                : t("加 Contractor", "Add contractor")
              : editing.mode === "member"
                ? `${editing.contractorName} · ${editing.code ? t("编辑", "Edit") : t("加分包商 / 工人", "Add subcontractor / worker")}`
                : `${editing.name} · ${t("内部维修工", "In-house worker")}`
          }
          footer={
            <button onClick={save} disabled={saving} className="btn-primary w-full">
              {saving ? t("保存中...", "Saving...") : t("保存", "Save")}
            </button>
          }
        >
          <PersonForm editing={editing} form={form} setForm={setForm} allScopes={allScopes} />
        </Sheet>
      )}

      {adding && (
        <Sheet
          open
          onClose={() => setAdding(false)}
          title={t("加内部维修工", "Add in-house worker")}
          footer={
            <button onClick={addInternal} disabled={saving} className="btn-primary w-full">
              {saving ? t("保存中...", "Saving...") : t("加进名单", "Add")}
            </button>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-gray-500">
              {t(
                "选一个员工账号，系统给他加上 Worker 身份：报修「指派 → 在职员工」会列出他，他也可以切换到 Worker 看自己的报修任务。",
                "Pick a staff account; it gets the Worker identity — it then shows under in-house staff when assigning repairs, and they can switch to Worker to see their jobs."
              )}
            </p>
            <select value={addUserId} onChange={(e) => setAddUserId(e.target.value)} className="input">
              <option value="">{t("选员工...", "Select staff...")}</option>
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.email}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-400">
              {t("没有账号的人（例如新请的师傅），先在「用户」开账号，身份勾 Worker。", "No account yet (e.g. a new technician)? Create one on the Users page with the Worker identity.")}
            </p>
          </div>
        </Sheet>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        message={confirm?.message ?? ""}
        danger={confirm?.danger}
        onConfirm={runConfirm}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function SmallBtn({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${danger ? "bg-rose-50 text-rose-700 hover:bg-rose-100" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}
    >
      {children}
    </button>
  );
}

function MissingPill({ p }: { p: Person }) {
  const { t } = useLanguage();
  const miss = missingInfo(p);
  if (!miss.length) return null;
  return <Pill tone="amber">{t("缺：", "Missing: ") + miss.map((k) => t(MISSING_LABELS[k].zh, MISSING_LABELS[k].en)).join("、")}</Pill>;
}

/** Phone (call + WhatsApp), IC, bank, 负责什么, notes. */
function Details({ p, scope, notes }: { p: Person; scope: string[]; notes?: string | null }) {
  const { t } = useLanguage();
  const wa = waNumber(p.phone);
  return (
    <div className="mt-2 space-y-1.5 text-sm">
      {scope.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {scope.map((s) => (
            <Pill key={s} tone="teal">
              {s}
            </Pill>
          ))}
        </div>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
        <dt className="text-gray-400">{t("电话", "Phone")}</dt>
        <dd className="min-w-0 break-words">
          {p.phone ? (
            <>
              <a href={`tel:${p.phone}`} className="text-brand underline">
                {p.phone}
              </a>
              {wa && (
                <a href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs font-semibold text-teal-700">
                  WhatsApp
                </a>
              )}
            </>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </dd>
        <dt className="text-gray-400">IC / Passport</dt>
        <dd className="min-w-0 break-words">{p.icOrPassport || <span className="text-gray-300">—</span>}</dd>
        <dt className="text-gray-400">{t("银行", "Bank")}</dt>
        <dd className="min-w-0 break-words">
          {p.bankName || p.bankAccountNumber ? (
            <>
              {p.bankName ?? "?"} · <span className="font-mono">{p.bankAccountNumber ?? "?"}</span>
              {p.bankAccountName && <span className="text-gray-500">（{p.bankAccountName}）</span>}
            </>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </dd>
        <dt className="text-gray-400">{t("车牌", "Car plate")}</dt>
        <dd className="min-w-0 break-words">
          {(p.carPlates ?? []).length ? (
            <span className="font-mono">{p.carPlates.join("、")}</span>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </dd>
        <dt className="text-gray-400">{t("报修", "Repairs")}</dt>
        <dd>{t(`${p.jobCount} 单`, `${p.jobCount} jobs`)}</dd>
      </dl>
      {notes && <div className="rounded-lg bg-gray-50 px-2.5 py-1.5 text-xs text-gray-600">{notes}</div>}
    </div>
  );
}

function PersonForm({
  editing,
  form,
  setForm,
  allScopes,
}: {
  editing: Editing;
  form: Form;
  setForm: (f: Form) => void;
  allScopes: string[];
}) {
  const { t } = useLanguage();
  const [custom, setCustom] = useState("");
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const toggle = (s: string) => set({ scope: form.scope.includes(s) ? form.scope.filter((x) => x !== s) : [...form.scope, s] });
  const addCustom = () => {
    const s = custom.trim();
    if (s && !form.scope.includes(s)) set({ scope: [...form.scope, s] });
    setCustom("");
  };
  const chips = Array.from(new Set([...allScopes, ...form.scope]));
  const label = "mb-1 block text-xs font-medium text-gray-600";

  return (
    <div className="space-y-3">
      {editing.mode !== "internal" && (
        <div>
          <label className={label}>
            {editing.mode === "contractor" ? t("Contractor / 公司名字 *", "Contractor / company name *") : t("名字 *", "Name *")}
          </label>
          <input className="input" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
      )}
      {editing.mode === "member" && (
        <div>
          <label className={label}>{t("是什么", "Type")}</label>
          <div className="flex gap-2">
            {(["SUBCONTRACTOR", "WORKER"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => set({ kind: k })}
                className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${form.kind === k ? "bg-brand text-white" : "bg-gray-100 text-gray-700"}`}
              >
                {t(MEMBER_KIND_LABELS[k].zh, MEMBER_KIND_LABELS[k].en)}
              </button>
            ))}
          </div>
        </div>
      )}
      {editing.mode === "contractor" && (
        <div>
          <label className={label}>{t("联络人", "Contact person")}</label>
          <input className="input" value={form.contactName} onChange={(e) => set({ contactName: e.target.value })} />
        </div>
      )}
      <div>
        <label className={label}>{t("电话", "Phone")}</label>
        <input className="input" type="tel" inputMode="tel" placeholder="012-345 6789" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
      </div>
      <div>
        <label className={label}>IC / Passport</label>
        <input className="input" value={form.icOrPassport} onChange={(e) => set({ icOrPassport: e.target.value })} />
      </div>
      <div>
        <label className={label}>{t("银行", "Bank")}</label>
        <input className="input" list="tech-banks" value={form.bankName} onChange={(e) => set({ bankName: e.target.value })} />
        <datalist id="tech-banks">
          {BANKS.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </div>
      <div>
        <label className={label}>{t("户口号码", "Account number")}</label>
        <input className="input font-mono" inputMode="numeric" value={form.bankAccountNumber} onChange={(e) => set({ bankAccountNumber: e.target.value })} />
      </div>
      <div>
        <label className={label}>{t("户口名字（跟名字不一样才填）", "Account holder (only if different)")}</label>
        <input className="input" value={form.bankAccountName} onChange={(e) => set({ bankAccountName: e.target.value })} />
      </div>
      <div>
        <label className={label}>{t("车牌（申请 permit、登记停车用）", "Car plate (for permits / parking)")}</label>
        <div className="space-y-2">
          {form.carPlates.map((p, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input font-mono uppercase"
                placeholder="WRF8100"
                value={p}
                onChange={(e) => set({ carPlates: form.carPlates.map((x, j) => (j === i ? e.target.value : x)) })}
                onBlur={() => set({ carPlates: form.carPlates.map((x, j) => (j === i ? cleanCarPlate(x) : x)) })}
              />
              <button
                type="button"
                onClick={() => set({ carPlates: form.carPlates.filter((_, j) => j !== i) })}
                className="shrink-0 rounded-lg bg-rose-50 px-3 text-xs font-semibold text-rose-700"
              >
                {t("删", "Remove")}
              </button>
            </div>
          ))}
          {form.carPlates.length < 10 && (
            <button type="button" onClick={() => set({ carPlates: [...form.carPlates, ""] })} className="btn-soft text-sm">
              + {t("加车牌", "Add car plate")}
            </button>
          )}
        </div>
      </div>
      <div>
        <label className={label}>{t("负责什么", "Handles")}</label>
        <div className="flex flex-wrap gap-1.5">
          {chips.map((s) => {
            const on = form.scope.includes(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => toggle(s)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${on ? "bg-teal-600 text-white" : "bg-gray-100 text-gray-700"}`}
              >
                {on ? "✓ " : ""}
                {s}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            className="input"
            placeholder={t("其他工种，例如：防水", "Other, e.g. waterproofing")}
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustom();
              }
            }}
          />
          <button type="button" onClick={addCustom} className="btn-soft shrink-0">
            {t("加", "Add")}
          </button>
        </div>
      </div>
      {editing.mode !== "internal" && (
        <div>
          <label className={label}>{t("备注", "Notes")}</label>
          <textarea
            className="input"
            rows={2}
            placeholder={t("例如：价钱、负责哪些楼盘、要提前几天约", "e.g. rates, which properties, how many days' notice")}
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

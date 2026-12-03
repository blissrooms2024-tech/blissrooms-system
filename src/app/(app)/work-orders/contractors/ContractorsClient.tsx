"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/LanguageProvider";
import { useToast } from "@/components/Toast";
import { CARD, PageNote, PageTitle } from "@/components/PageUI";
import Pill from "@/components/Pill";
import Sheet from "@/components/Sheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import { IconChevronLeft, IconPlus } from "@/components/icons";
import { api } from "../ui";

interface Contractor {
  id: string;
  name: string;
  idNumber: string | null;
  carPlate: string | null;
  phone: string | null;
  trade: string | null;
  notes: string | null;
  active: boolean;
  orderCount: number;
}
const EMPTY = { name: "", idNumber: "", carPlate: "", phone: "", trade: "", notes: "", active: true };

/** 师傅资料库: name, IC / passport, car plate, phone and trade — what the building permit asks for. */
export default function ContractorsClient() {
  const { t } = useLanguage();
  const toast = useToast();
  const [list, setList] = useState<Contractor[] | null>(null);
  const [editing, setEditing] = useState<Contractor | "new" | null>(null);
  const [f, setF] = useState(EMPTY);
  const [deleting, setDeleting] = useState<Contractor | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const d = await api<{ contractors: Contractor[] }>("/api/contractors", "GET");
    if (d.success) setList(d.contractors);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  function openEdit(c: Contractor | "new") {
    setEditing(c);
    setF(c === "new" ? EMPTY : { name: c.name, idNumber: c.idNumber ?? "", carPlate: c.carPlate ?? "", phone: c.phone ?? "", trade: c.trade ?? "", notes: c.notes ?? "", active: c.active });
  }

  async function save() {
    if (!f.name.trim()) return toast.warning(t("名字一定要填", "Name is required"));
    setSaving(true);
    const d = editing === "new" ? await api("/api/contractors", "POST", f) : await api(`/api/contractors/${(editing as Contractor).id}`, "PATCH", f);
    setSaving(false);
    if (!d.success) return toast.danger(d.message || "");
    toast.success(d.message || "✅");
    setEditing(null);
    load();
  }

  const label = "mb-1 block text-sm text-gray-600";
  return (
    <div className="space-y-3">
      <Link href="/work-orders" className="inline-flex items-center gap-0.5 text-sm text-gray-500 hover:text-brand">
        <IconChevronLeft size={16} />
        {t("维修工单", "Work orders")}
      </Link>
      <PageTitle
        title={t("师傅资料库", "Contractors")}
        count={list?.filter((c) => c.active).length}
        subtitle={t("开单时直接选师傅，permit 要的资料自动带出来。IC / passport 只给 Boss / Admin 看。", "Pick a contractor on an order; the permit details come with them.")}
        action={
          <button type="button" onClick={() => openEdit("new")} className="btn-primary flex items-center gap-1 text-sm">
            <IconPlus size={16} />
            {t("加师傅", "Add")}
          </button>
        }
      />
      {!list ? (
        <PageNote>{t("载入中...", "Loading...")}</PageNote>
      ) : list.length === 0 ? (
        <PageNote>{t("还没有师傅", "No contractors yet")}</PageNote>
      ) : (
        <div className="space-y-2">
          {list.map((c) => (
            <button key={c.id} type="button" onClick={() => openEdit(c)} className={`${CARD} block w-full text-left hover:bg-gray-50`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-gray-900">{c.name}</span>
                {c.trade && <Pill tone="violet">{c.trade}</Pill>}
                {!c.active && <Pill>{t("停用", "Inactive")}</Pill>}
                <span className="text-xs text-gray-400">{t(`${c.orderCount} 张工单`, `${c.orderCount} orders`)}</span>
              </div>
              <div className="mt-0.5 text-xs text-gray-500">
                {c.phone || t("没有电话", "No phone")} · {t("车牌", "Car")} {c.carPlate || "—"} · IC / Passport {c.idNumber || "—"}
              </div>
              {(!c.idNumber || !c.carPlate || !c.phone) && <div className="mt-0.5 text-xs text-amber-700">{t("申请 permit 要的资料还没齐", "Permit details missing")}</div>}
            </button>
          ))}
        </div>
      )}

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t("加师傅", "Add contractor") : t("改师傅资料", "Edit contractor")}
        footer={
          <button type="button" disabled={saving} onClick={save} className="btn-primary w-full">
            {saving ? t("保存中...", "Saving...") : t("保存", "Save")}
          </button>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className={label}>{t("名字", "Name")}</span>
            <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("工种", "Trade")}</span>
              <input className="input" value={f.trade} placeholder={t("冷气 / 水喉 / 电…", "Air-con / plumbing…")} onChange={(e) => setF({ ...f, trade: e.target.value })} />
            </label>
            <label className="block">
              <span className={label}>{t("电话", "Phone")}</span>
              <input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("IC 号码（外国人给 passport）", "IC / passport")}</span>
              <input className="input" value={f.idNumber} onChange={(e) => setF({ ...f, idNumber: e.target.value })} />
            </label>
            <label className="block">
              <span className={label}>{t("车牌号码", "Car plate")}</span>
              <input className="input uppercase" value={f.carPlate} onChange={(e) => setF({ ...f, carPlate: e.target.value })} />
            </label>
          </div>
          <label className="block">
            <span className={label}>{t("备注", "Notes")}</span>
            <textarea className="input" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </label>
          {editing !== "new" && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />
              {t("还在用（不勾 = 停用，开单时不出现）", "Active")}
            </label>
          )}
          {editing && editing !== "new" && (
            <button type="button" onClick={() => setDeleting(editing)} className="text-xs text-rose-600">
              {t("删除这个师傅", "Delete")}
            </button>
          )}
        </div>
      </Sheet>

      <ConfirmDialog
        open={!!deleting}
        danger
        title={t("删除师傅", "Delete contractor")}
        message={t(`确定删除 ${deleting?.name}？做过工单的师傅不能删，改成停用。`, `Delete ${deleting?.name}?`)}
        confirmLabel={t("删除", "Delete")}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const c = deleting!;
          setDeleting(null);
          const d = await api(`/api/contractors/${c.id}`, "DELETE");
          if (d.success) {
            toast.success(d.message || "✅");
            setEditing(null);
            load();
          } else toast.danger(d.message || "");
        }}
      />
    </div>
  );
}

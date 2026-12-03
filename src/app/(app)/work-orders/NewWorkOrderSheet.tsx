"use client";

import { useEffect, useState } from "react";
import Sheet from "@/components/Sheet";
import FilePicker from "@/components/FilePicker";
import { useToast } from "@/components/Toast";
import { useLanguage } from "@/components/LanguageProvider";
import UnitRoomSelect, { EMPTY_PICK, pickOf, useUnitTree, type UnitRoomValue } from "@/components/UnitRoomSelect";
import { todayMY } from "@/lib/todoText";
import { SOURCES, URGENCIES, URGENCY, type Source } from "@/lib/workOrders";
import { api, MediaThumb, uploadWorkOrderFile } from "./ui";

export interface Prefill {
  propertyCode: string;
  roomCode: string;
  problem: string;
  requestCode: string;
}

interface Contractor {
  id: string;
  name: string;
  trade: string | null;
  active: boolean;
}

/** 接单登记 (SOP step 1): Room code picked from the system's rooms, problem, source, report date,
 * urgency, 负责人, who pays, in-house or contractor, and the 报修 video. */
export default function NewWorkOrderSheet({
  open,
  onClose,
  onCreated,
  me,
  people,
  prefill,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (code: string) => void;
  me: string;
  people: { id: string; name: string }[];
  prefill: Prefill | null;
}) {
  const { t } = useLanguage();
  const toast = useToast();
  const tree = useUnitTree();
  const [pick, setPick] = useState<UnitRoomValue>(EMPTY_PICK);
  const [contractors, setContractors] = useState<Contractor[]>([]);
  const [f, setF] = useState({
    source: "TENANT" as Source,
    reportedDate: todayMY(),
    problem: prefill?.problem ?? "",
    details: "",
    urgency: 0,
    assigneeId: me,
    payer: "COMPANY",
    ownerConsentNeeded: false,
    workerType: "IN_HOUSE",
    contractorId: "",
  });
  const [videos, setVideos] = useState<string[]>([]);
  const [uploading, setUploading] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    api<{ contractors: Contractor[] }>("/api/contractors", "GET").then((d) => d.success && setContractors(d.contractors.filter((c) => c.active)));
  }, [open]);

  // The room a tenant's 报修 came from, once the unit list is in.
  useEffect(() => {
    if (prefill?.propertyCode && tree && !pick.unit) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPick(pickOf(tree, prefill.propertyCode, prefill.roomCode));
    }
  }, [prefill, tree, pick.unit]);

  // 负责人 defaults to me when I'm on the list, otherwise the first one.
  useEffect(() => {
    if (people.length && !people.some((p) => p.id === f.assigneeId)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setF((x) => ({ ...x, assigneeId: people[0].id }));
    }
  }, [people, f.assigneeId]);

  async function addVideo(file: File) {
    setUploading(0);
    try {
      const url = await uploadWorkOrderFile(file, setUploading);
      setVideos((v) => [...v, url]);
    } catch (e) {
      toast.danger((e as Error).message || t("上传失败", "Upload failed"));
    } finally {
      setUploading(null);
    }
  }

  async function submit() {
    if (!pick.unit) return toast.warning(t("请选单位（房间不选 = 整个单位）", "Pick the unit"));
    if (!f.problem.trim()) return toast.warning(t("请写问题", "Describe the problem"));
    if (!f.urgency) return toast.warning(t("请选紧急程度", "Pick the urgency"));
    setSaving(true);
    const d = await api<{ code: string }>("/api/work-orders", "POST", {
      ...f,
      propertyCode: pick.unit,
      roomCode: pick.room,
      requestCode: prefill?.requestCode ?? "",
      videosReport: videos,
    });
    setSaving(false);
    if (!d.success) return toast.danger(d.message || t("开单失败", "Couldn't save"));
    toast.success(d.message || "✅");
    onCreated(d.code);
  }

  const label = "mb-1 block text-sm text-gray-600";
  return (
    <Sheet
      open={open}
      onClose={onClose}
      tall
      title={t("开维修工单", "New work order")}
      footer={
        <button type="button" onClick={submit} disabled={saving || uploading !== null} className="btn-primary w-full">
          {saving ? t("开单中...", "Saving...") : t("开单", "Open work order")}
        </button>
      }
    >
      <div className="space-y-3">
        {prefill?.requestCode && <p className="rounded-lg bg-brand-light px-3 py-2 text-xs text-brand">{t(`从租客报修 ${prefill.requestCode} 开单`, `From tenant report ${prefill.requestCode}`)}</p>}
        <UnitRoomSelect units={tree ?? []} value={pick} onChange={setPick} rooms="optional" roomLabelText={t("房间（不选 = 整个单位）", "Room (blank = whole unit)")} />
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("来源", "Source")}</span>
            <select className="input" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as Source })}>
              {(Object.keys(SOURCES) as Source[]).map((s) => (
                <option key={s} value={s}>
                  {t(SOURCES[s].zh, SOURCES[s].en)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("报修日期", "Reported")}</span>
            <input type="date" className="input" max={todayMY()} value={f.reportedDate} onChange={(e) => setF({ ...f, reportedDate: e.target.value })} />
          </label>
        </div>
        <label className="block">
          <span className={label}>{t("问题", "Problem")}</span>
          <input className="input" value={f.problem} placeholder={t("例如：冷气不冷", "e.g. Air-con not cooling")} onChange={(e) => setF({ ...f, problem: e.target.value })} />
        </label>
        <label className="block">
          <span className={label}>{t("详细说明（可不填）", "Details (optional)")}</span>
          <textarea className="input" rows={2} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} />
        </label>

        <div>
          <span className={label}>{t("紧急程度", "Urgency")}</span>
          <div className="space-y-1.5">
            {URGENCIES.map((u) => (
              <label key={u} className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 ${f.urgency === u ? "border-brand bg-brand-light" : "border-gray-200"}`}>
                <input type="radio" name="urgency" className="mt-1" checked={f.urgency === u} onChange={() => setF({ ...f, urgency: u })} />
                <span className="text-sm">
                  <b>
                    {u} {URGENCY[u].zh}
                  </b>
                  <span className="text-gray-500">
                    {" "}
                    · {t("回复", "Reply")} {URGENCY[u].reply} · {t("开始处理", "Start")} {URGENCY[u].start}
                  </span>
                  <span className="block text-xs text-gray-400">{URGENCY[u].examples}</span>
                </span>
              </label>
            ))}
          </div>
          {f.urgency === 1 && <p className="mt-1 text-xs text-rose-700">{t("紧急：可以先处理，后补 permit 和报价，但当天要把工单写完整。漏水影响楼下 unit 要同时通知 management。", "Emergency: fix first, fill in permit and quote the same day.")}</p>}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("负责人", "Owner")}</span>
            <select className="input" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={label}>{t("谁付钱", "Who pays")}</span>
            <select className="input" value={f.payer} onChange={(e) => setF({ ...f, payer: e.target.value })}>
              <option value="COMPANY">{t("公司（正常损耗）", "Company (wear and tear)")}</option>
              <option value="TENANT">{t("Tenant（tenant 弄坏）", "Tenant (tenant broke it)")}</option>
            </select>
          </label>
        </div>
        {f.payer === "TENANT" && <p className="text-xs text-amber-700">{t("开工前把报修视频和报价发给 tenant。Tenant 不付就从押金扣。", "Send the video and quote to the tenant before work starts.")}</p>}

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={f.ownerConsentNeeded} onChange={(e) => setF({ ...f, ownerConsentNeeded: e.target.checked })} />
          <span>
            {t("坏的是 owner 的家具或电器（需要 owner 同意）", "It's the owner's furniture / appliance (owner must agree)")}
            <span className="block text-xs text-gray-400">{t("Owner 同意之前不能派工", "No dispatch until the owner agrees")}</span>
          </span>
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("内部或外判", "Who fixes it")}</span>
            <select className="input" value={f.workerType} onChange={(e) => setF({ ...f, workerType: e.target.value, contractorId: "" })}>
              <option value="IN_HOUSE">{t("内部（1 小时内修得好）", "In-house")}</option>
              <option value="CONTRACTOR">{t("外判（师傅）", "Contractor")}</option>
            </select>
          </label>
          {f.workerType === "CONTRACTOR" && (
            <label className="block">
              <span className={label}>{t("师傅（可以之后选）", "Contractor (can pick later)")}</span>
              <select className="input" value={f.contractorId} onChange={(e) => setF({ ...f, contractorId: e.target.value })}>
                <option value="">{t("— 之后选 —", "— Later —")}</option>
                {contractors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.trade ? ` · ${c.trade}` : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div>
          <span className={label}>{t("报修视频或照片", "Report video / photo")}</span>
          <p className="mb-1.5 text-xs text-gray-400">{t("门牌号 → 房间号 → 问题特写 → 周围环境；一边拍一边讲问题。避开租客的私人物品。", "Door no. → room no. → close-up → surroundings.")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {videos.map((v) => (
              <MediaThumb key={v} url={v} onRemove={() => setVideos((x) => x.filter((y) => y !== v))} />
            ))}
            <FilePicker onFiles={(fs) => fs[0] && addVideo(fs[0])} accept="video/*,image/*" size="sm" disabled={uploading !== null} label={uploading !== null ? `${t("上传中", "Uploading")} ${uploading}%` : t("上传", "Upload")} />
          </div>
        </div>
      </div>
    </Sheet>
  );
}

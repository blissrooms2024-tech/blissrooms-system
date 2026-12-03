/**
 * 一键生成信息 — the 维修 SOP 第 8 部分 templates, filled in from the work order, ready to copy to
 * WhatsApp: the Malay dispatch (to the contractor), the Chinese dispatch, and the English notice
 * to the tenant. Blanks the system doesn't know (e.g. the one-time door code — never stored) stay
 * as ____ for Yi Xuan to fill in.
 */
import { MATERIALS_BY } from "@/lib/workOrders";

export interface MessageInput {
  startDate: string | null;
  startTime: string | null;
  address: string | null;
  roomRef: string;
  problem: string;
  issues: string[];
  method: string | null;
  materialsBy: string | null;
  permitStatus: string | null;
  parking: string | null;
  estDuration: string | null;
  tenantName: string | null;
}

const BLANK = "____";
const or = (v: string | null | undefined) => (v && v.trim() ? v.trim() : BLANK);

/** "2026-12-07" + "10:00" → "7/12/2026 10:00" */
export function whenText(date: string | null, time: string | null): string {
  if (!date) return BLANK;
  const [y, m, d] = date.split("-");
  return `${Number(d)}/${Number(m)}/${y}${time ? ` ${time}` : ""}`;
}

function issueLines(i: MessageInput): string {
  const list = i.issues.filter((x) => x.trim());
  const items = list.length ? list : [i.problem];
  return items.map((x, n) => `${n + 1}. ${x.trim()}`).join("\n");
}

export function dispatchMalay(i: MessageInput): string {
  const materials = i.materialsBy === "COMPANY" ? MATERIALS_BY.COMPANY.ms : i.materialsBy === "WORKER" ? MATERIALS_BY.WORKER.ms : "Bliss Rooms / Tukang";
  const permit =
    i.permitStatus === "NOT_NEEDED"
      ? "Tidak perlu"
      : i.permitStatus === "APPROVED"
        ? "Sudah diluluskan (sila hantar nama, no. IC/pasport, no. kereta dan no. telefon sehari sebelum)"
        : "Dalam proses (sila hantar nama, no. IC/pasport, no. kereta dan no. telefon sehari sebelum)";
  return [
    "ARAHAN KERJA PEMBAIKAN – Bliss Rooms",
    `Tarikh & masa sampai: ${whenText(i.startDate, i.startTime)}`,
    `Alamat: ${or(i.address)}`,
    `Unit / Bilik (Room code): ${i.roomRef}`,
    "Masalah:",
    issueLines(i),
    `Cara pembaikan: ${or(i.method)}`,
    `Bahan disediakan oleh: ${materials}`,
    `Permit: ${permit}`,
    "Waktu kerja: Isnin-Jumaat 9pg-5ptg, Sabtu 9pg-1ptg. Ahad & cuti umum tidak boleh",
    `Akses: Kad akses dalam peti surat (kalau tiada, minta guard scan lif; GT1 mesti ada kad) / Kod pintu sementara ${BLANK}`,
    `Parking: ${or(i.parking)}`,
    "WAJIB:",
    "- Ambil video SEBELUM mula kerja",
    "- Selepas siap, ambil video dari sudut yang SAMA untuk setiap item, uji fungsi, dan tunjuk kawasan sudah bersih",
    "- Jumpa masalah lain? Ambil video dan tanya dulu sebelum buat",
    "- Hantar resit / invois",
    "- Jaminan 30 hari untuk masalah yang sama",
    'Sila balas "OK" untuk sahkan.',
  ].join("\n");
}

export function dispatchChinese(i: MessageInput): string {
  const materials = i.materialsBy === "COMPANY" ? MATERIALS_BY.COMPANY.zh : i.materialsBy === "WORKER" ? MATERIALS_BY.WORKER.zh : "Bliss Rooms / 师傅";
  const permit =
    i.permitStatus === "NOT_NEEDED"
      ? "不需要"
      : i.permitStatus === "APPROVED"
        ? "已经批准（请提前1天给名字、IC/passport 号码、车牌、电话）"
        : "申请中（请提前1天给名字、IC/passport 号码、车牌、电话）";
  return [
    "维修派工单 – Bliss Rooms",
    `到达日期和时间：${whenText(i.startDate, i.startTime)}`,
    `地址：${or(i.address)}`,
    `Unit / 房间（Room code）：${i.roomRef}`,
    "问题：",
    issueLines(i),
    `做法：${or(i.method)}`,
    `材料由谁买：${materials}`,
    `Permit：${permit}`,
    "开工时间：星期一至五 9am-5pm，星期六 9am-1pm，星期天和公共假期不能做",
    `进门：Access card 在 mailbox（没有就叫保安 scan lift；GT1 一定要有卡）/ 临时密码 ${BLANK}`,
    `停车：${or(i.parking)}`,
    "一定要做：",
    "- 开工前拍修前视频",
    "- 做好后用同一个角度拍每一项、试用、拍清理好的现场",
    "- 发现其他问题先拍视频问过，不要自己加工",
    "- 交收据或 invoice",
    "- 同一个问题 30 天内保修",
    '请回复 "OK" 确认。',
  ].join("\n");
}

export function tenantNotice(i: MessageInput): string {
  return [
    `Hi ${or(i.tenantName)}, this is Bliss Rooms.`,
    `Our technician will come to fix ${i.problem.trim() || BLANK} at your room (${i.roomRef}).`,
    `Date & time: ${whenText(i.startDate, i.startTime)}`,
    `Estimated duration: ${or(i.estDuration)}`,
    "If you are not at home, we will let the technician in with a one-time door code, which will be cancelled right after the job.",
    "Please reply to confirm, or let us know a better time. Thank you!",
  ].join("\n");
}

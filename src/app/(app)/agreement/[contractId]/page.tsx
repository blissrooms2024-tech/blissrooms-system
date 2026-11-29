"use client";

import { useEffect, useRef, useState, use } from "react";
import AgreementDocument, { AgreementContract } from "@/components/AgreementDocument";
import { useToast } from "@/components/Toast";
import { useT } from "@/components/LanguageProvider";
import { COMPANY_AUTO_SIGNATURE } from "@/lib/config";

export default function AgreementPage({ params }: { params: Promise<{ contractId: string }> }) {
  const { contractId } = use(params);
  const toast = useToast();
  const t = useT();
  const [contract, setContract] = useState<AgreementContract | null>(null);
  const [error, setError] = useState("");
  /** 公司盖章 — printed as the Negotiator's signature when the company signs that part itself. */
  const [stamp, setStamp] = useState<{ url: string | null; canEdit: boolean }>({ url: null, canEdit: false });
  const [uploading, setUploading] = useState(false);
  const printAreaRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(`/api/contracts/${contractId}`)
      .then((r) => r.json())
      .then((data) => {
        if (!data.success) {
          setError(data.message);
          return;
        }
        setContract(data.contract);
      })
      .catch(() => setError("出错，请稍后再试"));
    fetch("/api/company-stamp")
      .then((r) => r.json())
      .then((data) => {
        if (data.success) setStamp({ url: data.url, canEdit: data.canEdit });
      })
      .catch(() => {});
  }, [contractId]);

  function uploadStamp(file: File | undefined) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      toast.warning(t("图片太大了，请用 3MB 以下的", "That image is too big — please use one under 3MB"));
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      setUploading(true);
      try {
        const res = await fetch("/api/company-stamp", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataUrl: reader.result }),
        });
        const data = await res.json();
        if (data.success) {
          setStamp((s) => ({ ...s, url: data.url }));
          toast.success(data.message);
        } else toast.danger(data.message);
      } catch {
        toast.danger(t("网络连接失败，请检查网络后重试", "Network connection failed — please check your connection and try again"));
      } finally {
        setUploading(false);
        if (fileRef.current) fileRef.current.value = "";
      }
    };
    reader.readAsDataURL(file);
  }

  function printContract() {
    if (!printAreaRef.current) return;
    const html = printAreaRef.current.innerHTML;
    const w = window.open("", "_blank");
    if (!w) {
      toast.warning("浏览器拦截了弹出式窗口，请允许弹窗后再试一次");
      return;
    }
    w.document.write(
      `<html><head><title>Tenancy Agreement - Bliss Rooms</title><meta charset="utf-8">` +
        `<style>body{margin:0;padding:34px;max-width:820px;margin:auto;}@media print{@page{margin:14mm;}}</style>` +
        `</head><body>${html}</body></html>`
    );
    w.document.close();
    setTimeout(() => w.print(), 400);
  }

  const companySigned = contract?.agentSignature === COMPANY_AUTO_SIGNATURE;

  return (
    <div className="rounded-xl bg-white p-5 shadow-sm">
      {error && <div className="text-sm text-red-600">{error}</div>}
      {!contract && !error && <div className="text-sm text-gray-500">载入中...</div>}
      {contract && (
        <>
          {companySigned && stamp.canEdit && (
            <div className="no-print mb-3 flex flex-wrap items-center gap-2.5 rounded-xl bg-violet-50 px-3.5 py-3 text-sm text-gray-700">
              <span className="min-w-0 flex-1">
                {stamp.url
                  ? t("这张合同由公司签，Negotiator 签名的位置用的是公司盖章。", "The company signs this contract — its stamp is printed as the Negotiator's signature.")
                  : t(
                      "这张合同由公司签。上传公司盖章后，续约合同和公司开的合同，Negotiator 签名的位置都会自动放盖章。",
                      "The company signs this contract. Upload the company stamp and it's printed as the Negotiator's signature on every renewal and company contract."
                    )}
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => uploadStamp(e.target.files?.[0])}
              />
              <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="btn-primary shrink-0">
                {uploading ? t("上传中...", "Uploading...") : stamp.url ? t("换盖章", "Replace stamp") : t("上传公司盖章", "Upload company stamp")}
              </button>
            </div>
          )}
          <div className="mb-3 text-right no-print">
            <button onClick={printContract} className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800">
              🖨️ 打印 / 存 PDF
            </button>
          </div>
          <div ref={printAreaRef}>
            <AgreementDocument c={contract} companyStamp={stamp.url} />
          </div>
        </>
      )}
    </div>
  );
}

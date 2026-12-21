"use client";
import QRCode from "qrcode";
import { useEffect, useState } from "react";

/**
 * The address a label points to. Phones' built-in cameras open it in the
 * browser; the Crewdesk app's scanner reads the code from it. Set
 * NEXT_PUBLIC_WEB_URL if staff reach the site at a different address than
 * the one you print labels from.
 */
export function assetQrUrl(code: string) {
  const base = process.env.NEXT_PUBLIC_WEB_URL ?? (typeof window !== "undefined" ? window.location.origin : "");
  return `${base.replace(/\/$/, "")}/q/${code}`;
}

export async function qrSvg(value: string) {
  return QRCode.toString(value, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}

export function QrCode({ value, size = 160 }: { value: string; size?: number }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    qrSvg(value).then(setSvg);
  }, [value]);
  return <div className="qr" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Label sizes: large (4″ × 2″) and small (2.6″ × 1″) sheets, or a 50 × 30 mm (2″ × 1.18″) thermal label printer's roll. */
export type LabelSize = "large" | "small" | "thermal";
const QR_PX: Record<LabelSize, number> = { large: 130, small: 84, thermal: 98 };

/** A printable label: QR, asset name and its code (for typing in if the QR is damaged). */
export function AssetLabel({ asset, company, size = "large" }: { asset: { name: string; qrCode: string; licensePlate?: string | null; serialNumber?: string | null }; company: string; size?: LabelSize }) {
  const id = asset.licensePlate || asset.serialNumber;
  // On a thermal label the QR and words sit in one block, so the whole block can be moved (and shrunk to fit) as one
  // when the office nudges the print into the middle of its labels.
  const inner = (
    <>
      <QrCode value={assetQrUrl(asset.qrCode)} size={QR_PX[size]} />
      <div className="label-text">
        <div className="label-name">{asset.name}</div>
        {id && <div className="label-sub">{id}</div>}
        <div className="label-sub">Scan to inspect or report an issue</div>
        {size === "thermal"
          ? <><div className="label-sub label-co">{company}</div><div className="label-code">{asset.qrCode}</div></>
          : <div className="label-code">{company} · {asset.qrCode}</div>}
      </div>
    </>
  );
  return (
    <div className={`label label-${size}`} data-label={asset.qrCode}>
      {size === "thermal" ? <div className="label-body">{inner}</div> : inner}
    </div>
  );
}

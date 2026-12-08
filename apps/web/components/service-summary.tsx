"use client";
import { PHOTO_LABEL_NAMES, type ServiceSummary } from "@crewdesk/shared";

const longDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * One finished service, as a customer sees it: when and where, what was done and by whom (first name), what was
 * applied, the photos meant for them, and the next service on the calendar. No prices. The page a "your service is
 * complete" message opens shows it, and so does the portal for each finished service on its Services page.
 * `photoSrc`: where one of its photos is fetched from (the link's own address, or the signed-in portal's).
 */
export function ServiceSummaryView({ data, photoSrc, heading }: { data: ServiceSummary; photoSrc: (photoId: string) => string; heading: string }) {
  return (
    <>
      <div className="pt-card" data-service-summary>
        <h1 className="pt-h2">{heading}</h1>
        <p style={{ margin: "0 0 4px" }}><strong>{longDate(data.completedOn)}</strong>{data.completedTime ? <span className="pt-muted"> · finished at {data.completedTime}</span> : null}</p>
        {data.address && <p style={{ margin: "0 0 4px" }}>{data.address}</p>}
        {data.by && <p className="pt-note" style={{ margin: 0 }}>Serviced by {data.by}</p>}
      </div>
      <div className="pt-card" data-what-was-done>
        <h2 className="pt-h2">What we did</h2>
        <p style={{ margin: "0 0 6px" }}><strong>{data.title}</strong></p>
        {data.services.length > 0 && <ul style={{ margin: 0, paddingLeft: 20 }}>{data.services.map((s, i) => <li key={i}>{s}</li>)}</ul>}
      </div>
      {data.products && data.products.length > 0 && (
        <div className="pt-card" data-products>
          <h2 className="pt-h2">What we applied</h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {data.products.map((p, i) => <li key={i}>{p.name}{p.area ? <span className="pt-muted"> · {p.area}</span> : null}{p.targets ? <span className="pt-muted"> · for {p.targets}</span> : null}</li>)}
          </ul>
        </div>
      )}
      {data.photos.length > 0 && (
        <div className="pt-card" data-photos>
          <h2 className="pt-h2">Photos</h2>
          <div className="pt-photos">
            {data.photos.map((p) => (
              <a key={p.id} href={photoSrc(p.id)} target="_blank" rel="noopener noreferrer" className="pt-photo">
                <img src={photoSrc(p.id)} alt={`${PHOTO_LABEL_NAMES[p.label]}${p.caption ? `: ${p.caption}` : ""}`} loading="lazy" />
                <span><strong>{PHOTO_LABEL_NAMES[p.label]}</strong>{p.caption ? ` · ${p.caption}` : ""}</span>
              </a>
            ))}
          </div>
        </div>
      )}
      {data.notes && (
        <div className="pt-card" data-notes>
          <h2 className="pt-h2">Notes from your technician</h2>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{data.notes}</p>
        </div>
      )}
      {data.next && (
        <div className="pt-card" data-next>
          <h2 className="pt-h2">Your next service</h2>
          <p style={{ margin: 0 }}>{data.next.title}: <strong>{longDate(data.next.date)}</strong></p>
          <p className="pt-note" style={{ margin: "4px 0 0" }}>The day can move with the weather. We&apos;ll let you know if it does.</p>
        </div>
      )}
    </>
  );
}

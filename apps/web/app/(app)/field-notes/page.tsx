"use client";
import { FieldNotesList } from "@/components/field-notes";

/**
 * Notes from the Field: what techs tell the office from a stop in the phone app. Only the office reads them; they
 * never go to the customer. Read one, and when it's about every visit at a property, put it in the property's notes.
 */
export default function FieldNotesPage() {
  return (
    <div>
      <h1>Notes from the Field</h1>
      <p className="muted" style={{ marginTop: -6 }}>What techs send the office from a stop. Customers never see these.</p>
      <FieldNotesList />
    </div>
  );
}

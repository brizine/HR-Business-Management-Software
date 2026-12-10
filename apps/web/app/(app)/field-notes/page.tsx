"use client";
import { FieldNotesList } from "@/components/field-notes";
import { PageHead } from "@/components/ui";

/**
 * Notes from the Field: what techs tell the office from a stop in the phone app. Only the office reads them; they
 * never go to the customer. Read one, and when it's about every visit at a property, put it in the property's notes.
 */
export default function FieldNotesPage() {
  return (
    <div>
      <PageHead title="Notes from the Field" sub="What techs send the office from a stop. Customers never see these." />
      <FieldNotesList />
    </div>
  );
}

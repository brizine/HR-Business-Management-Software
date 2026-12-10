"use client";
import { PageHead } from "@/components/ui";
import { FormBuilder } from "@/components/visit-forms";

/** Resources → Visit Forms → New Form. */
export default function NewVisitFormPage() {
  return (
    <div className="hw hwf" data-lkeep="">
      <PageHead title="Visit Form" back="/visit-forms" />
      <FormBuilder />
    </div>
  );
}

"use client";
import { Needs } from "@/components/needs";
import { PageHead } from "@/components/ui";
import { FormBuilder } from "@/components/visit-forms";

/** Resources → Visit Forms → New Form. */
export default function NewVisitFormPage() {
  return (
    <Needs area="customers" title="Visit Form">
      <div className="hw hwf" data-lkeep="">
        <PageHead title="Visit Form" back="/visit-forms" />
        <FormBuilder />
      </div>
    </Needs>
  );
}

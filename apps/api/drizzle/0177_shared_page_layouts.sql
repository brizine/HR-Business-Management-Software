-- The test company's pages now follow the real company's page layouts (it keeps none of its own). A layout the
-- owner saved while in the test company was told "everyone now sees it", yet reached nobody in the real company.
-- Those are carried over once: a page the real company has not arranged takes the test company's arrangement; a
-- page arranged in both keeps the real company's.
UPDATE "companies" AS real
SET "page_layouts" = test."page_layouts" || real."page_layouts"
FROM "companies" AS test
WHERE test."test_of_company_id" = real."id"
  AND test."page_layouts" IS NOT NULL
  AND test."page_layouts" <> '{}'::jsonb;

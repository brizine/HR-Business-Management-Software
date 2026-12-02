-- Customer Info moved out of the customer page's two columns to the top of the page (with the account panel at its
-- right), so its layout-editor id loses the columns' prefix. Saved layouts follow it, keeping the box's moved or
-- hidden details.
UPDATE "companies" SET "page_layouts" = replace("page_layouts"::text, 'page/detail-columns/main-info', 'page/main-info')::jsonb
WHERE "page_layouts"::text LIKE '%page/detail-columns/main-info%';

/**
 * The bucket's client settings (S3_ENDPOINT, S3_REGION and the two keys). Values pasted into a host's settings page
 * can carry spaces, and Cloudflare's bucket page shows its S3 address with the bucket's name on the end
 * (https://<account>.r2.cloudflarestorage.com/crewdesk-files); the name is S3_BUCKET's job, so it comes off here.
 */
export function s3Settings(env: Record<string, string | undefined> = process.env) {
  const bucket = env.S3_BUCKET?.trim();
  let endpoint = env.S3_ENDPOINT?.trim().replace(/\/+$/, "") || undefined;
  if (endpoint && bucket && endpoint.endsWith(`/${bucket}`)) endpoint = endpoint.slice(0, -(bucket.length + 1));
  return {
    region: env.S3_REGION?.trim() || "auto",
    endpoint,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID?.trim() ?? "", secretAccessKey: env.S3_SECRET_ACCESS_KEY?.trim() ?? "" },
  };
}

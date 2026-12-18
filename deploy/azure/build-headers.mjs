import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const html = readFileSync("client/dist/index.html", "utf8");
const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
  .filter(
    ([, attributes, body]) => !/\bsrc\s*=/.test(attributes) && body.trim(),
  )
  .map(
    ([, , body]) =>
      `'sha256-${createHash("sha256").update(body).digest("base64")}'`,
  );
writeFileSync(
  "deploy/azure/headers.conf",
  [
    `add_header Content-Security-Policy "default-src 'self';base-uri 'self';connect-src 'self';font-src 'self' data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self' ${hashes.join(" ")};style-src 'self' 'unsafe-inline'" always;`,
    "add_header X-Content-Type-Options nosniff always;",
    "add_header X-Frame-Options SAMEORIGIN always;",
    "add_header Referrer-Policy no-referrer always;",
    "add_header Strict-Transport-Security 'max-age=31536000' always;",
  ].join("\n") + "\n",
);

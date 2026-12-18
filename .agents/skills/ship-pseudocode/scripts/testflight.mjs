// Usage: node testflight.mjs latest | status <build>
// latest prints the newest TestFlight upload's build number; status prints a build's processing state.
// Reads T3CODE_ASC_KEY_ID, T3CODE_ASC_ISSUER_ID and T3CODE_IOS_BUNDLE_ID from the environment or .env.local.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readEnvLocal() {
  try {
    return NodeUtil.parseEnv(
      NodeFS.readFileSync(new URL("../../../../.env.local", import.meta.url), "utf8"),
    );
  } catch {
    return {};
  }
}

const env = { ...readEnvLocal(), ...process.env };
const keyId = env.T3CODE_ASC_KEY_ID;
const issuer = env.T3CODE_ASC_ISSUER_ID;
const bundleId = env.T3CODE_IOS_BUNDLE_ID;
if (!keyId || !issuer || !bundleId) {
  fail("Missing T3CODE_ASC_KEY_ID, T3CODE_ASC_ISSUER_ID or T3CODE_IOS_BUNDLE_ID in .env.local.");
}

const [command, build] = process.argv.slice(2);
if (command !== "latest" && !(command === "status" && /^\d+$/.test(build ?? ""))) {
  fail("Usage: node testflight.mjs latest | status <build>");
}

const key = NodeCrypto.createPrivateKey(
  NodeFS.readFileSync(`${NodeOS.homedir()}/.appstoreconnect/private_keys/AuthKey_${keyId}.p8`),
);
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned = `${encode({ alg: "ES256", kid: keyId, typ: "JWT" })}.${encode({
  iss: issuer,
  iat: now,
  exp: now + 600,
  aud: "appstoreconnect-v1",
})}`;
const signature = NodeCrypto.sign("sha256", Buffer.from(unsigned), {
  key,
  dsaEncoding: "ieee-p1363",
});
const token = `${unsigned}.${signature.toString("base64url")}`;

async function get(query) {
  const response = await fetch(`https://api.appstoreconnect.apple.com/v1/${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await response.json();
  if (!response.ok) {
    fail(`App Store Connect ${response.status}: ${body.errors?.map((e) => e.detail).join("; ")}`);
  }
  return body.data;
}

const apps = await get(
  `apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=bundleId`,
);
const app = apps.find((candidate) => candidate.attributes.bundleId === bundleId);
if (!app) fail(`No App Store Connect app has bundle id ${bundleId}.`);

if (command === "latest") {
  // The newest upload, not the highest number: four October 2026 builds carry date-style numbers.
  const [newest] = await get(
    `builds?filter[app]=${app.id}&sort=-uploadedDate&limit=1&fields[builds]=version`,
  );
  const number = Number(newest?.attributes.version);
  if (!Number.isInteger(number)) fail(`App Store Connect lists no numbered build for ${bundleId}.`);
  console.log(number);
} else {
  const [found] = await get(
    `builds?filter[app]=${app.id}&filter[version]=${build}&sort=-uploadedDate&limit=1&fields[builds]=processingState`,
  );
  console.log(found ? found.attributes.processingState : "NOT_LISTED");
}

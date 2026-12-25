import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Password } from "./records.js";

// The password of the operator: which one may be set, its slow hash and what is stored of it.

// Characters are code points. The bytes are looked at first, before anything else is done.
export const passwordLimits = { fewest: 12, most: 128, bytes: 512 } as const;

// The one cost that is written and the only one that is used. 128 MiB and about 200 ms. A
// row that names another one was not written here. The values are those of OWASP for scrypt.
export const cost = "scrypt 17 8 1";
const parameters = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 } as const;

export type SlowHash = (password: Buffer, salt: Buffer) => Promise<Buffer>;
export const slowHash: SlowHash = (password, salt) => new Promise((done, failed) => {
  scrypt(password, salt, 32, parameters, (error, result) => error ? failed(error) : done(result));
});

// The bytes that are hashed, or null for a text that is not even tried. Two keyboards can
// write the same letter in two ways, so both are brought to one. That can make a text
// longer, so the bound holds before and after it.
export function passwordBytes(password: unknown): Buffer | null {
  if (typeof password !== "string" || !password.length || password.length > passwordLimits.bytes ||
    Buffer.byteLength(password) > passwordLimits.bytes || /\p{Surrogate}/u.test(password)) return null;
  const bytes = Buffer.from(password.normalize("NFC"));
  return bytes.length > passwordLimits.bytes ? null : bytes;
}

// Words that stand in the lists of common passwords. A password of 12 characters is mostly
// one of them with something added, so it is compared without its digits and signs.
const common = new Set(`
abcdef abcdefg abcdefgh abcdefghi abcdefghij abcdefghijkl abcdefghijklmnopqrstuvwxyz access account admin adminadmin
administrator alexander amanda america american andrea andrew angel angela animal anthony apple april arsenal asdf
asdfasdf asdfgh asdfghjk asdfghjkl asdfghjklqwertyuiop ashley august austin autumn azerty azertyuiop babygirl backup
badboy banana barcelona baseball basketball batman benjamin bigdaddy birthday blackcat blessed blink bonjour bubbles
buster butterfly butterflies california carlos caroline changeit changeme changemenow changemeplease charlie charlotte
cheese chelsea chester chicago chicken chocolate christian christine christopher computer contrasena cookie cooper
corvette cowboy cowboys creative crystal daniel danielle database december default defaultpassword diamond dolphin
donald dragon dragonball eagles edward elephant elizabeth eminem evergreen everton facebook family february ferrari
flower football forever forgot forgotpassword freedom friday friend friends gabriel garfield george gfhjkm
ginger giovanni google grandma guest guitar hallo hallohallo hamster hannah happy harley heather hello hellohello
helloworld hockey hollywood home hunter iceman iloveu iloveyou iloveyousomuch iloveyouforever incorrect internet
isabella jackson jasmine jennifer jessica jesus jesuschrist jonathan jordan joseph joshua january july june justin
kennwort killer kimberly kristina ladybug lakers lauren letmein letmeinnow letmeinplease liberty lightning linkedin
liverpool login london love lovelove loveme lovely loveyou lucky madison maggie manager manchester manchesterunited
marina marlboro martin master matrix matthew melissa mercedes merlin metallica michael michelle microsoft midnight
minecraft monday money monkey monster morgan mother motdepasse mustang mynameis mypassword nathan nicholas nicole
ninja nintendo november october oliver onelove orange pass passme passpass passphrase password passwordpassword
passwort passwortpasswort patrick peanut pepper phoenix player please pokemon police porsche precious princess private
purple pussycat qazwsx qazwsxedc qazwsxedcrfv qwer qwert qwerty qwertyqwerty qwertyui qwertyuiop qwertyuiopasdfghjkl
qwertyuiopasdfghjklzxcvbnm qwertz qwertzuiop rainbow ranger raspberry rebecca richard robert rockyou ronaldo root
samantha samsung sandra saturday scooter secret secretpassword secretsecret security september server service shadow
silver simple skywalker slipknot snoopy soccer sophie spiderman spring starwars steelers stephanie strawberry summer
summertime sunday sunflower sunshine superman superstar support sweetheart sweety system taylor temp temporary test
testing testtest testpassword thomas thunder thursday tigger tinkerbell tomcat trustme trustno trustnoone tuesday
unicorn unknown user username vanessa veronica victoria volleyball warcraft wednesday welcome welcomehome
welcometothe whatever william windows winner winter wizard wordpass worldcup xxxxxx yankees yellow zaq zaqwsx zxcvbn
zxcvbnm`.trim().split(/\s+/));
const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}]/gu, "");

export type Weak = "short" | "long" | "common" | "pattern" | "address";
// Why this password may not be set, or null. host is the hostname of the page.
export function weakness(password: unknown, host: string): Weak | null {
  if (typeof password !== "string" || !password.length) return "short";
  if (!passwordBytes(password)) return "long";
  const plain = password.normalize("NFKC").toLowerCase(), points = [...plain];
  // As it was typed, and as it is hashed. Either can be the shorter one.
  const lengths = [password, password.normalize("NFC")].map(text => [...text].length);
  if (Math.min(...lengths) < passwordLimits.fewest) return "short";
  if (Math.max(...lengths) > passwordLimits.most) return "long";
  // One character or a short group again and again, or a row such as 123456789012.
  if (/^(.{1,4}?)\1+.{0,3}$/su.test(plain)) return "pattern";
  const steps = points.slice(1).map((point, index) => point.codePointAt(0)! - points[index]!.codePointAt(0)!);
  if ([1, -1].some(by => steps.every(step => step === by || step === -9 * by))) return "pattern";
  const word = letters(plain);
  if (common.has(word) || (word && [...common].some(item => word === item + item))) return "common";
  return word === "agentrelay" || (word && (word === letters(host) || word === letters(host.split(".")[0]!))) ? "address" : null;
}

// secret is the random value in the credential store. Without it the database gives nothing
// to guess against, and neither does the store alone.
const checkOf = (secret: string, hash: Buffer) => createHmac("sha256", Buffer.from(secret, "hex")).update(hash).digest();

export const newSalt = () => randomBytes(16).toString("hex");
export const entryOf = (number: number, salt: string, secret: string, hash: Buffer): Password =>
  ({ number, salt, cost, check: checkOf(secret, hash).toString("hex") });

// Whether a row can be used at all. A cost that somebody wrote there is never tried.
export const usable = (stored: Password) =>
  stored.cost === cost && /^[a-f0-9]{32}$/.test(stored.salt) && /^[a-f0-9]{64}$/.test(stored.check);

export const matches = (stored: Password, secret: string, hash: Buffer) =>
  timingSafeEqual(Buffer.from(stored.check, "hex"), checkOf(secret, hash));

// What an invite (/j/<code>) says of itself where WhatsApp and Messages look before anybody opens
// it. Pure functions, used by api/join.js; tested in inviteHtml.test.js against the real
// index.html. It names the business or the community, never the person who was invited.

import { appBanner, card, languageOf, oneLine, photoAddress, withoutOwn } from "./document.js";

const WORDS = {
  en: {
    member: (name) => [`${name} invited you`, "Connect your membership in MTDRB Go: your plan, your classes and your progress in one place."],
    business: (name) => [`Connect with ${name}`, "Your membership, bookings and progress in one place, in MTDRB Go."],
    community: (name) => [`Join ${name}`, "A community in MTDRB Go: events, challenges and news from people who train together."],
  },
  ar: {
    member: (name) => [`دعوة من ${name}`, "اربط عضويتك في MTDRB Go: خطتك وحصصك وتقدمك في مكان واحد."],
    business: (name) => [`اربط حسابك مع ${name}`, "عضويتك وحجوزاتك وتقدمك في مكان واحد، في MTDRB Go."],
    community: (name) => [`انضم إلى ${name}`, "مجتمع في MTDRB Go: فعاليات وتحديات وأخبار ممن يتدربون معًا."],
  },
};

const plural = new Intl.PluralRules("ar");
const AR_DAYS = { zero: () => "أيام مجانية", one: () => "يوم مجاني", two: () => "يومان مجانًا", few: (n) => `${n} أيام مجانية`, many: (n) => `${n} يومًا مجانًا`, other: (n) => `${n} يوم مجانًا` };

// A friend's link says nothing about who sent it, so neither is their language known: both.
const friend = (days) => [
  `${days} free ${days === 1 ? "day" : "days"} of MTDRB Go · ${AR_DAYS[plural.select(days)](days)}`,
  "From a friend: log your food, training and progress. هدية من صديق: سجّل طعامك وتمارينك وتقدمك.",
];
const ANY = ["An invite to MTDRB Go · دعوة إلى MTDRB Go", "Your gym, your coach and your own training in one app. ناديك ومدربك وتمارينك في تطبيق واحد."];

/** The picture for what has none of its own: a friend's link and a community's. */
const appPicture = (site) => `${site}/screens/og-go.jpg`;

/** index.html as this invite. `invite` is what invite_open() answered. */
export function inviteHtml(shell, invite, { code, site, photos, appId = null }) {
  const name = invite.business ?? invite.name;
  const open = invite.state === "open";
  const [heading, about] = !open ? ANY : invite.kind === "friend" ? friend(Number(invite.days)) : name ? WORDS[languageOf(name)][invite.kind](oneLine(name, 60)) : ANY;
  const own = photoAddress(photos, invite.cover_path || invite.logo_path);
  const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
  const html = card(withoutOwn(shell), {
    heading, about,
    address: `${site}/j/${shown}`,
    image: (open && own) || appPicture(site),
    alt: open && own ? name : "MTDRB Go",
    wide: !open || !own || Boolean(invite.cover_path),
    listed: false,
  });
  return open ? appBanner(html, appId, `j/${shown}`) : html;
}

/** index.html for a code nobody has. The page asks for the code again. */
export const goneInviteHtml = (shell) => {
  const [heading, about] = ANY;
  return card(withoutOwn(shell), { heading, about, address: null, image: null, alt: null, wide: false, listed: false });
};

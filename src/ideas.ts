/**
 * What to make a short about.
 *
 * Two sources. The shelf is written down here, so it is free and works with no
 * connection. Brainstorming asks the writing model, starting from whatever the
 * person has in mind, and can go further in the direction of an idea they liked.
 *
 * An idea is a topic and its first line. The topic says what the video is; the
 * first line is what decides whether anybody stays, so it is judged with it.
 */
import { z } from 'zod';
import { CATEGORIES } from './app/topics.js';
import { MODELS } from './config.js';
import { log } from './log.js';
import { generate, toInt32Seed, type ModelRequest } from './providers/model.js';

/** `article` is its page on English Wikipedia: what it is about, and how many people are reading up on it. */
export type Idea = { topic: string; hook: string; article: string };

/** Every one of these is on the record. Nothing goes in that cannot be looked up. */
const SHELF: Record<string, readonly (readonly [string, string, string])[]> = {
  physics: [
    ['The lake that suffocated 1,700 people overnight', 'In 1986 a lake in Cameroon killed almost everyone around it, and not one of them drowned.', 'Lake Nyos disaster'],
    ['Why the Titanic snapped in half', 'The iceberg did not break the Titanic in two. Its own weight did.', 'Sinking of the Titanic'],
    ['The bridge that twisted itself apart', 'A bridge in Washington tore itself to pieces in wind you could walk through.', 'Tacoma Narrows Bridge (1940)'],
    ['The flood made of molasses', 'In 1919 a wave of syrup as tall as a house hit Boston faster than people could run.', 'Great Molasses Flood'],
    ['How a hotel walkway failed because of one nut', 'One small change to a drawing doubled the load on a single nut, and 114 people died.', 'Hyatt Regency walkway collapse'],
    ['Why sugar can explode like a bomb', 'In 2008 a sugar factory in Georgia blew up, and the explosive was the sugar.', '2008 Georgia sugar refinery explosion'],
    ['The sound that went around the world', 'Krakatoa was heard almost 3,000 miles away, by people who thought it was cannon fire.', '1883 eruption of Krakatoa'],
    ['The skyscraper that could have fallen in a storm', 'A student asked one question about a New York tower, and engineers started welding it in secret at night.', 'Citicorp Center engineering crisis'],
    ['The airliner that ran out of fuel in the sky', 'A mix-up between pounds and kilograms left a full Boeing 767 gliding with no engines.', 'Gimli Glider'],
    ['Why crowds crush people who never fall', 'In a crowd crush, people die standing up, and the reason is closer to water than to panic.', 'Crowd collapses and crushes'],
    ['The rubber ring that destroyed Challenger', 'One cold morning, a strip of rubber was too stiff to spring back.', 'Space Shuttle Challenger disaster'],
    ['The dam that failed because the mountain moved', 'The dam at Vajont never broke. It is still standing, and 2,000 people still died.', 'Vajont Dam'],
  ],
  survival: [
    ['The woman who fell two miles and walked out', 'Juliane Koepcke fell from a plane still strapped to her seat, and woke up alone in the Amazon.', 'Juliane Koepcke'],
    ['The man struck by lightning seven times', 'Lightning hit one park ranger in seven different years, and it was never what killed him.', 'Roy Sullivan'],
    ['Nearly three days trapped in a sunken ship', 'Divers were collecting bodies from a wreck when a hand reached out and held on.', 'Harrison Okene'],
    ['The man who survived both atomic bombs', 'He got home from Hiroshima, and was telling his boss about it when the second one fell.', 'Tsutomu Yamaguchi'],
    ['438 days adrift in the Pacific', 'He left Mexico for a day of fishing and came ashore in the Marshall Islands.', 'José Salvador Alvarenga'],
    ['The crew who walked off the ice', 'Their ship was crushed by the ice of Antarctica, and all 28 people on it lived.', 'Imperial Trans-Antarctic Expedition'],
  ],
  crime: [
    ['The man who sold the Eiffel Tower', 'He sold it for scrap, got away with it, and came back to sell it again.', 'Victor Lustig'],
    ['The theft that made the Mona Lisa famous', 'For two years she was missing, and people queued to look at the empty wall.', 'Mona Lisa'],
    ['The hijacker who jumped and was never found', 'He ordered a drink, took the money, and stepped out of the back of a plane.', 'D. B. Cooper'],
    ['The painter who fooled the Nazis to save his life', 'To escape a charge of treason, he had to prove his masterpiece was a fake by painting another.', 'Han van Meegeren'],
    ['Caught by a piece of software and a floppy disk', 'A killer asked the police if a floppy disk could be traced. They said no.', 'Dennis Rader'],
    ['The museum heist with empty frames still on the wall', 'Two men in police uniforms took half a billion dollars of art, and the frames still hang empty.', 'Isabella Stewart Gardner Museum theft'],
  ],
  space: [
    ['The cosmonaut who could not get back in', 'On the first spacewalk, his suit swelled until it no longer fitted through the door.', 'Alexei Leonov'],
    ['The planet where it may rain glass sideways', 'It looks like a calm blue world. The wind moves faster than a rifle bullet.', 'HD 189733 b'],
    ['What happens if you take off your helmet in space', 'You would not explode or freeze. You would have about fifteen seconds to think about it.', 'Space exposure'],
    ['The spacecraft still talking from outside the solar system', 'It left in 1977, its radio has about the power of a fridge light, and we can still hear it.', 'Voyager 1'],
    ['The signal nobody could explain', 'In 1977 a telescope heard 72 seconds of something, and it has never come back.', 'Wow! signal'],
    ['The probe lost to inches', 'One team worked in metric and the other did not, and a Mars orbiter paid for it.', 'Mars Climate Orbiter'],
  ],
  body: [
    ['The man whose skull was pierced by an iron bar', 'An iron rod went through his head, and minutes later he was sitting up and talking.', 'Phineas Gage'],
    ['The woman who cannot feel fear', 'Scientists tried snakes, haunted houses and horror films. Nothing worked, except one thing.', 'S.M. (patient)'],
    ['Why you cannot tickle yourself', 'Your brain knows what your hand is about to do, and turns the feeling down before it arrives.', 'Tickling'],
    ['The man who forgot every new day', 'A surgeon removed a small part of his brain, and he never made another lasting memory.', 'Henry Molaison'],
    ['The doctor who drank bacteria to prove a point', 'Nobody believed him about ulcers, so he swallowed the evidence.', 'Barry Marshall'],
    ['The doctor who took out his own appendix', 'He was the only doctor at his Antarctic base, and he was also the patient.', 'Leonid Rogozov'],
  ],
  nature: [
    ['The shrimp that punches light out of water', 'It hits so fast that the water boils and flashes.', 'Mantis shrimp'],
    ['The fungus that steers ants', 'It makes the ant climb, bite down and die in exactly the right place.', 'Ophiocordyceps unilateralis'],
    ['The frog that freezes solid and wakes up', 'Its heart stops for the winter. In spring it starts again.', 'Wood frog'],
    ['The jellyfish that grows young again', 'When it is hurt or old, it can turn back into its own childhood.', 'Turritopsis dohrnii'],
    ['Wolves did not need to be many to change a park', 'Yellowstone brought back a few dozen wolves, and scientists still argue about what they changed.', 'History of wolves in Yellowstone'],
    ['The animal that survives open space', 'It was put outside a spacecraft with no protection, and some of them came back and had young.', 'Tardigrade'],
  ],
  history: [
    ['The man who said no to nuclear war', 'A Soviet computer reported five American missiles, and one officer decided the computer was wrong.', 'Stanislav Petrov'],
    ['The town that could not stop dancing', 'In 1518 people in Strasbourg began to dance in the street, and for weeks some could not stop.', 'Dancing plague of 1518'],
    ['The war Australia lost to birds', 'The army brought machine guns. The emus brought more emus.', 'Emu War'],
    ['The soldier who fought for 29 years too long', 'The Second World War ended in 1945. Nobody he believed told him until 1974.', 'Hiroo Onoda'],
    ['The year without a summer', 'A volcano in Indonesia erupted, and the next June it snowed in New England.', 'Year Without a Summer'],
    ['The concrete that heals itself', 'Roman harbours have stood in the sea for two thousand years, and small cracks can fill themselves in.', 'Roman concrete'],
  ],
  money: [
    ['The flower that cost as much as a house', 'In 1637 one tulip bulb could be priced like a home, and then nobody would buy.', 'Tulip mania'],
    ['The man who threw away a fortune in bitcoin', 'He cleared out his desk, and a hard drive with thousands of bitcoin went to the dump.', 'James Howells'],
    ['The trader who broke a 233-year-old bank', 'One man hid his losses in a secret account until there was no bank left.', 'Nick Leeson'],
    ['The country where money was cheaper than firewood', 'In 1923 German families burned banknotes, because wood cost more.', 'Hyperinflation in the Weimar Republic'],
    ['Two pizzas that cost 10,000 bitcoin', 'It was lunch. It became the most expensive meal in history.', 'Bitcoin'],
  ],
  science: [
    ['The ball of metal that killed two scientists', 'The same lump of plutonium killed two people, nine months apart, because of a slip of the hand.', 'Demon core'],
    ['The accident that gave us penicillin', 'He went on holiday, left a dirty dish behind, and came home to a different century.', 'Penicillin'],
    ['The radioactive boy scout', 'A teenager tried to build a nuclear reactor in his mother\'s garden shed.', 'David Hahn'],
    ['The melted chocolate bar that became the microwave', 'An engineer stood near a radar machine, and the sweet in his pocket melted.', 'Microwave oven'],
    ['The deepest hole ever dug', 'The Soviets drilled more than seven miles down, and the rock began to behave like plastic.', 'Kola Superdeep Borehole'],
  ],
  technology: [
    ['The machine that overdosed its patients', 'The safety lock had been moved into software, and the software had a bug.', 'Therac-25'],
    ['The rocket destroyed by one number too big', 'A number did not fit in the space it was given, and 37 seconds later the rocket was gone.', 'Ariane flight V88'],
    ['The light bulb that has burned since 1901', 'It hangs in a California fire station, and it has outlived several cameras pointed at it.', 'Centennial Light'],
    ['The plane that landed with its roof torn off', 'Part of the cabin was gone at 24,000 feet, and the pilots still landed it.', 'Aloha Airlines Flight 243'],
    ['Why planes have round windows', 'The first jet airliners came apart in the sky, and the corners were part of the answer.', 'De Havilland Comet'],
  ],
  books: [
    ['Frankenstein is not who you think', 'The monster has no name, and he can quote poetry.', 'Frankenstein'],
    ['The book written entirely without the letter e', 'It is a whole novel, and the most common letter in English never appears.', 'Gadsby (novel)'],
    ['Why nobody stops Gregor Samsa turning into an insect', 'He wakes up as an insect, and his first worry is being late for work.', 'The Metamorphosis'],
    ['1984 ends with an appendix for a reason', 'The last pages look like notes. Some readers think they change the ending.', 'Nineteen Eighty-Four'],
  ],
  film: [
    ['The shark in Jaws barely works', 'It broke so often that Spielberg hid it, and that is why it is frightening.', 'Jaws (film)'],
    ['Does the top fall at the end of Inception', 'Everyone watches the top. Watch what he does instead.', 'Inception'],
    ['Why the Joker never tells the same story', 'He explains his scars twice, and the two answers cannot both be true.', 'Joker (The Dark Knight)'],
  ],
  anime: [
    ['Why Light loses in Death Note', 'He had a perfect weapon, and he lost because he needed to be seen winning.', 'Death Note'],
    ['Why nobody can touch Gojo', 'You never reach him, because the distance never runs out.', 'Satoru Gojo'],
    ['The rule that runs Fullmetal Alchemist', 'To gain something you must give something, and the brothers paid before they understood.', 'Fullmetal Alchemist'],
  ],
  versus: [
    ['Polar bear vs Siberian tiger', 'One is heavier, one is faster, and the ground decides.', 'Polar bear'],
    ['Roman legion vs Macedonian phalanx', 'This one really happened, and the winner was not the stronger wall.', 'Roman legion'],
    ['Orca vs great white shark', 'When orcas arrive, the sharks leave, and they can stay away for months.', 'Orca'],
  ],
};

/** The whole shelf, for the page to deal from. Free, and needs no connection. */
export function shelf(): (Idea & { category: string })[] {
  return Object.entries(SHELF).flatMap(([category, ideas]) => ideas.map(([topic, hook, article]) => ({ category, topic, hook, article })));
}

const SYSTEM = [
  'You find subjects for 30-50 second vertical videos that strangers watch to the end and send to a friend.',
  'You only use things that really happened or are really so. You return JSON and nothing else.',
].join(' ');

/** A few from the shelf, so the model hears how one should sound. */
export function examples(category: string): string {
  const near = SHELF[category] ?? SHELF['physics']!;
  return [...near.slice(0, 3), ...SHELF['history']!.slice(0, 2)].map(([topic, hook]) => `- ${topic} / ${hook}`).join('\n');
}

export type Ask = {
  count: number;
  category: string;
  /** What the person has in mind, in their own words. May be empty. */
  about: string;
  /** An idea they liked, to go further in its direction. */
  like: string;
  avoid: readonly string[];
};

export function brainstormPrompt({ count, category, about, like, avoid }: Ask): string {
  const chosen = CATEGORIES[category] ?? CATEGORIES['any']!;
  const steer = [
    about === '' ? '' : `They have this in mind, and every idea must be about it: ${about}`,
    like === '' ? '' : `They liked this one: "${like}". Find others that work for the same reason: the same kind of surprise, in different events. Do not retell it.`,
    about !== '' || category === 'any' ? '' : `Subject: ${chosen.label}. Places to look: ${chosen.subjects.join('; ')}.`,
  ].filter(Boolean).join('\n');

  return `Find ${count} ideas for short videos.

${steer || 'Any subject.'}

What makes these travel:
- Something people already picture (a ship, a lake, a bridge, a lift, their own body) with a reason almost nobody knows. A famous event is welcome when the reason is the surprise. An obscure one needs stakes anybody feels.
- Lives, danger, a great deal of money, or something happening to the viewer's own body.
- One question that opens in the first second and can only be closed by watching: how, why, or what happened next.
- A cause that can be shown in pictures and explained in forty seconds.
- Something you would retell at dinner in one sentence.

This is the standard, for the voice and not to be returned:
${examples(category)}

Work like this: think of ${count * 3} candidates, throw out every one that a stranger would scroll past, and return only the best ${count}. Make them differ from one another in subject and in the kind of surprise.

For each one, in this order:
- event: what really happened or is so, with the name, place and year, and the cause as it is documented. This is where you catch yourself inventing.
- article: the exact title of the English Wikipedia article about that event or thing.
- sure: true only if every word of the topic and the hook follows from the event and you would bet on it. Exaggerating counts as false.
- topic: the title. Three to nine words, plain words a twelve year old knows, no full stop. It says what happened or asks why. Not a label such as "The hidden design flaw of X".
- hook: the first sentence spoken. Under 22 words, plain and exact, no "literally", "massive" or "deadly". A fact that seems impossible or unfair, never a question that can be answered with no, never "did you know", and it must not give the answer away.

They must be true:
- Each points at a real, well documented event, person, place, animal, machine or work. If you cannot name it, choose another. Never invent a person, a number or an ending.
- If a number, a date or a cause is disputed or you are unsure of it, leave it out of the hook.
- No conspiracy, nothing from current politics or ongoing wars, no lists, no self-help.
- For a book, film or series: name the real one, and do not give its ending away.
${avoid.length === 0 ? '' : `\nAlready shown, so nothing close to these:\n${avoid.map((each) => `- ${each}`).join('\n')}`}`;
}

const ideasSchema = z.object({ ideas: z.array(z.object({ event: z.string(), article: z.string().catch(''), sure: z.boolean(), topic: z.string().min(3).max(140), hook: z.string().min(3).max(400) })).min(1) });

/** The cheapest model knows too little and judges too kindly for this; this one thinks first. Three or four cents each time. */
const GEMINI_IDEAS = 'gemini-3.8-flash';

export async function brainstorm(ask: Ask): Promise<Idea[]> {
  const request: ModelRequest = {
    model: MODELS.llm.provider === 'gemini' ? GEMINI_IDEAS : MODELS.llm.writer,
    careful: true,
    systemInstruction: SYSTEM,
    prompt: brainstormPrompt(ask),
    temperature: 1,
    seed: toInt32Seed(Date.now()),
    maxOutputTokens: 14_000,
    responseSchema: {
      type: 'object',
      properties: { ideas: { type: 'array', items: { type: 'object', properties: { event: { type: 'string' }, article: { type: 'string' }, sure: { type: 'boolean' }, topic: { type: 'string' }, hook: { type: 'string' } }, required: ['event', 'article', 'sure', 'topic', 'hook'], propertyOrdering: ['event', 'article', 'sure', 'topic', 'hook'] } } },
      required: ['ideas'],
    },
    purpose: 'Brainstorming topics',
  };
  const response = await generate(request).catch((error: unknown) => {
    if (request.model === MODELS.llm.writer) throw error;
    log.warn(`ideas: ${request.model} did not answer (${(error as Error).message}), asking ${MODELS.llm.writer}`);
    return generate({ ...request, model: MODELS.llm.writer });
  });
  const { ideas } = ideasSchema.parse(JSON.parse(response.text));
  const seen = new Set(ask.avoid.map((each) => each.toLowerCase()));
  return ideas.filter(({ sure }) => sure).map(({ topic, hook, article }) => ({ topic: topic.trim().replace(/\.$/, ''), hook: hook.trim(), article: article.trim().replaceAll('_', ' ') }))
    .filter(({ topic }) => !seen.has(topic.toLowerCase()) && seen.add(topic.toLowerCase()))
    .slice(0, ask.count);
}

/**
 * What each everyday word is painted as, and in what colour, when there is no
 * model to ask. Written by hand, because the drawings are game icons: their
 * names include "fly" (an insect), "push" and "match", and a word is only safe
 * here if the thing is what it nearly always means.
 *
 * Each row: a colour, then words. "flower:daisy" is the word, then the drawing;
 * a word alone is a drawing of the same name.
 */
const ROWS: readonly (readonly [color: string, words: string])[] = [
  // Animals
  ['#c08a2e', 'bee honeybee:bee bumblebee:bee hive:beehive beehive honeycomb honey:honeypot lion camel kangaroo'],
  ['#a8674a', 'octopus squid crab lobster:crab shrimp deer fox squirrel monkey ape:gorilla horse:horse-head cow bull dog:sitting-dog puppy:sitting-dog sloth beaver'],
  ['#6f6a66', 'elephant rat mouse:rat gorilla wolf:wolf-head bat owl spider:spider-face ant scorpion penguin panda koala raccoon:raccoon-head badger anteater'],
  ['#4f7a8c', 'dolphin whale:sperm-whale shark:shark-jaws fish:tropical-fish jellyfish seahorse hummingbird bird:hummingbird dragonfly'],
  ['#c26a3a', 'tiger cat kitten:cat butterfly snail chicken hen:chicken rooster clownfish flamingo'],
  ['#6f8a4a', 'frog turtle:turtle tortoise crocodile:croc-jaws snake cobra gecko lizard:gecko chameleon:gecko dinosaur:diplodocus'],
  ['#8c7a5c', 'eagle:eagle-head sparrow duck goose swan ostrich sheep goat pig hedgehog bison animal:deer'],
  // Plants and food
  ['#c9583f', 'flower:daisy rose strawberry tomato cherry pepper:chili-pepper mushroom apple:shiny-apple meat'],
  ['#d0a02c', 'sunflower banana lemon cheese:cheese-wedge bread wheat corn grain pineapple'],
  ['#5f8a4c', 'tree:oak leaf:oak-leaf forest grass seed:seedling plant:seedling jungle cactus bamboo broccoli cabbage garden:seedling vine:vines'],
  ['#8a5a34', 'coffee:coffee-cup tea:teapot chocolate:chocolate-bar potato acorn coconut:coconuts cookie wood:log'],
  // Nature
  ['#e0a83a', 'sun star:staryu'],
  ['#7d8590', 'mountain:mountains rock:stone-pile cave:cave-entrance iceberg moon meteor:asteroid asteroid'],
  ['#4a86a6', 'ocean:waves sea:waves wave:waves river waterfall rain:raining snow:snowing'],
  ['#c4522e', 'fire:campfire volcano lava blood:droplets'],
  ['#4f7f9c', 'earth:world planet:world globe island tornado lightning:lightning-storm'],
  // People and the body
  ['#7a5f4c', 'person man:person woman:person writer:quill author:quill king:crown queen:crown doctor:stethoscope teacher farmer crowd:meeple'],
  ['#c77f86', 'brain heart:heart-organ lung:lungs stomach ear:human-ear'],
  ['#5b7f95', 'eye:eyeball skeleton tooth dna:dna1 atom virus hand'],
  // Things
  ['#8c5a3c', 'book:open-book novel:open-book library:bookshelf newspaper pen:quill pencil paper:papers map:treasure-map bag:backpack violin guitar piano:grand-piano'],
  ['#4f6f8c', 'car:city-car truck bus train:steam-locomotive ship:sailboat boat:sailboat submarine plane:airplane airplane rocket satellite bicycle:dutch-bike bike:dutch-bike helicopter'],
  ['#9a7444', 'house home:house castle church pyramid:great-pyramid temple:greek-temple lighthouse windmill bridge city:modern-city village farm:barn tower:watchtower hospital:hospital school:bookshelf'],
  ['#b98a2c', 'money:coins coin:coins gold:gold-bar bank crown trophy key bell:ringing-bell lamp:lantern candle:candles bulb:light-bulb idea:light-bulb telescope'],
  ['#6a6f7c', 'clock:alarm-clock hourglass phone:smartphone computer:laptop laptop camera:photo-camera robot:robot-antennas telephone:phone television:tv hammer:claw-hammer sword:broadsword umbrella bed microscope magnet:magnet'],
];

const PAINTED_AS = new Map<string, { icon: string; color: string }>();
for (const [color, words] of ROWS) {
  for (const entry of words.split(' ')) {
    const [word, icon] = entry.split(':');
    PAINTED_AS.set(word!, { icon: icon ?? word!, color });
  }
}

export const paintedAs = (word: string): { icon: string; color: string } | undefined => PAINTED_AS.get(word);
export const PAINTED_WORDS: readonly string[] = [...PAINTED_AS.keys()];

import { describe, expect, it } from 'vitest';
import { estimateRun } from '../src/spend.js';
import { plainStagings } from '../src/stages/action.js';
import { subjectIn } from '../src/stages/paintdirect.js';
import { SUBJECT_FLOOR, assign, phrasesFrom, singular, type Ranked } from '../src/stages/picturematch.js';

const picture = (title: string, subject: number, beats: number[], mentions?: boolean[]): Ranked => ({
  image: { title } as Ranked['image'],
  subject,
  beats,
  ...(mentions === undefined ? {} : { mentions }),
});

describe('singular', () => {
  it.each([
    ['octopuses', 'octopus'],
    ['octopus', 'octopus'],
    ['berries', 'berry'],
    ['bees', 'bee'],
    ['glass', 'glass'],
    ['glasses', 'glass'],
    ['lighthouses', 'lighthouse'],
    ['horses', 'horse'],
    ['viruses', 'virus'],
  ])('%s becomes %s', (word, expected) => expect(singular(word)).toBe(expected));
});

describe('phrasesFrom', () => {
  it('puts what the title and the script both name first', () => {
    const script = 'An octopus has three hearts. Octopus blood is blue, because it carries copper.';
    expect(phrasesFrom('why octopuses have three hearts', script)[0]?.text).toBe('octopus');
  });

  it('does not let a figure of speech in the title win', () => {
    const script = 'Visual agnosia hides the meaning of letters. With visual agnosia, letters look like shapes.';
    expect(phrasesFrom('The thief of words', script)[0]?.text).toBe('visual agnosia');
  });
});

describe('assign', () => {
  it('never shows a picture that is not of the subject', () => {
    expect(assign([picture('navy poster', SUBJECT_FLOOR - 0.01, [0.9])], 1)).toEqual([null]);
  });

  it('shows a thing one line names, on that line only', () => {
    const ranked = [picture('brain', 0.3, [0.2, 0.2]), picture('key', 0.1, [0.2, 0.3], [false, true])];
    expect(assign(ranked, 2)).toEqual([0, 1]);
  });

  it('uses a picture twice at most, and never twice running', () => {
    const chosen = assign([picture('a', 0.3, [1, 1, 1, 1, 1]), picture('b', 0.3, [0, 0, 0, 0, 0])], 5);
    expect(chosen).toEqual([0, 1, 0, 1, null]);
  });
});

describe('subjectIn', () => {
  it.each([
    ['Most octopuses would rather crawl.', 'octopus'],
    ['The other bees crowd around.', 'bee'],
    ['Then they fly straight to a flower.', 'flower'],
    ['Push it back, and it runs.', null],
  ])('%s -> %s', (line, expected) => expect(subjectIn(line)).toBe(expected));
});

describe('estimateRun', () => {
  it('prices making a video in one go like planning it', () => {
    const options = { ttsProvider: 'gemini', usdPerImage: 0, defaultImages: 0 };
    const make = estimateRun({ ...options, kind: 'make' });
    expect(make.usd).toBeGreaterThan(0);
    expect(make.usd).toBeCloseTo(estimateRun({ ...options, kind: 'plan' }).usd + estimateRun({ ...options, kind: 'produce' }).usd);
  });
});

describe('the stick figure with no key', () => {
  it('goes where the words go, and stays there until they move', () => {
    const staged = plainStagings(['A man walks into a kitchen and forgets why.', 'It happens to us all.', 'He sits down at his desk.', 'He wanted a cup of coffee.']);
    expect(staged.map((each) => each.scene)).toEqual(['room', 'room', 'office', 'room']);
    expect(staged[0]!.expression).toBe('confused');
    expect(staged[3]!.prop).toBe('cup');
  });
});

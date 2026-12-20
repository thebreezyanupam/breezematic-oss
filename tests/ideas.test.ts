import { describe, expect, it } from 'vitest';
import { CATEGORY_IDS } from '../src/app/topics.js';
import { brainstormPrompt, shelf } from '../src/ideas.js';

describe('the topics that come with the app', () => {
  it('has some for every subject, each once', () => {
    const ideas = shelf();
    for (const id of CATEGORY_IDS.filter((each) => each !== 'any')) expect(ideas.filter((each) => each.category === id).length, id).toBeGreaterThanOrEqual(3);
    expect(ideas.every((each) => CATEGORY_IDS.includes(each.category))).toBe(true);
    expect(new Set(ideas.map((each) => each.topic)).size).toBe(ideas.length);
  });
  it('is short enough to be a title', () => {
    for (const { topic } of shelf()) expect(topic.split(' ').length, topic).toBeLessThanOrEqual(13);
  });
});

describe('a brainstorm', () => {
  const ask = { count: 6, category: 'physics', about: '', like: '', avoid: [] };
  it('looks in the subject, unless something particular was asked for', () => {
    expect(brainstormPrompt(ask)).toContain('Hidden physics');
    const asked = brainstormPrompt({ ...ask, about: 'bridges', avoid: ['Why the Titanic snapped in half'] });
    expect(asked).toContain('bridges');
    expect(asked).not.toContain('Hidden physics');
    expect(asked).toContain('- Why the Titanic snapped in half');
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { splitMarkdownSections } from '../.test-build/markdownSections.js';

test('splits at top-level headings and keeps the preamble', () => {
  const md = [
    'intro line',
    '',
    '# Test execution',
    '- count: 3',
    '',
    '# Act - open page',
    '- Task count: 2',
    '',
    '# Assert - title',
    '- passed',
  ].join('\n');
  const { intro, sections } = splitMarkdownSections(md);
  assert.equal(intro, 'intro line');
  assert.deepEqual(
    sections.map((section) => section.title),
    ['Test execution', 'Act - open page', 'Assert - title'],
  );
  assert.equal(sections[0].body, '- count: 3');
  assert.equal(sections[2].body, '- passed');
  assert.deepEqual(
    sections.map((section) => section.key),
    ['section-0', 'section-1', 'section-2'],
  );
});

test('does not split on # lines inside fenced code blocks', () => {
  const md = [
    '# First',
    '```json',
    '# not a heading',
    '```',
    '# Second',
    'body',
  ].join('\n');
  const { sections } = splitMarkdownSections(md);
  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, 'First');
  assert.match(sections[0].body, /# not a heading/);
  assert.equal(sections[1].title, 'Second');
});

test('handles sub-headings and plain text without top-level headings', () => {
  const withSub = splitMarkdownSections('# Run\n## Detail\ntext');
  assert.equal(withSub.sections.length, 1);
  assert.equal(withSub.sections[0].title, 'Run');
  assert.equal(withSub.sections[0].body, '## Detail\ntext');

  const plain = splitMarkdownSections('just text\nno headings');
  assert.equal(plain.intro, 'just text\nno headings');
  assert.deepEqual(plain.sections, []);
});
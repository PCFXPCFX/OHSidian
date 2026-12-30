'use strict';

/**
 * Minimal reader for the requestPermissions array in a module.json5.
 *
 * The baseline gate must compare only requested permissions. A whole-file
 * regex would also pick up definePermissions (e.g. LOCK_WINDOW_CURSOR) and a
 * merged set would hide a permission dropped from just one module. This
 * reader therefore strips comments, isolates the requestPermissions array,
 * and returns its direct entries without requiring a JSON5 dependency.
 */

const fs = require('node:fs');

function stripComments(source, label) {
  let out = '';
  let i = 0;
  let quote = '';
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = '';
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
      if (i < source.length) {
        out += '\n';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i + 1 < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      if (i + 1 >= source.length) throw new Error(label + ': unterminated block comment');
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  if (quote) throw new Error(label + ': unterminated string literal');
  return out;
}

function arrayBody(source, label) {
  const clean = stripComments(source, label);
  const matches = [...clean.matchAll(/"requestPermissions"\s*:\s*\[/g)];
  if (matches.length !== 1) {
    throw new Error(label + ': expected exactly one requestPermissions array, found ' +
      matches.length);
  }
  const start = matches[0].index + matches[0][0].length - 1;
  let depth = 0;
  let quote = '';
  for (let i = start; i < clean.length; i++) {
    const ch = clean[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') depth++;
    if (ch === ']') {
      depth--;
      if (depth === 0) return clean.slice(start + 1, i);
    }
  }
  throw new Error(label + ': requestPermissions array is not closed');
}

function topLevelObjects(body, label) {
  const objects = [];
  let depth = 0;
  let start = -1;
  let quote = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) objects.push(body.slice(start, i + 1));
      if (depth < 0) throw new Error(label + ': unexpected closing brace in requestPermissions');
    }
  }
  if (depth !== 0) throw new Error(label + ': unterminated permission object');
  return objects;
}

function requestPermissionEntriesFromText(source, label) {
  return topLevelObjects(arrayBody(source, label), label).map((entry) => {
    const match = entry.match(/"name"\s*:\s*"([^"]+)"/);
    if (!match) throw new Error(label + ': requestPermissions entry without a name');
    return { name: match[1], source: entry };
  });
}

function readRequestPermissionEntries(file) {
  return requestPermissionEntriesFromText(fs.readFileSync(file, 'utf8'), file);
}

function readRequestPermissionNames(file) {
  return readRequestPermissionEntries(file).map((entry) => entry.name);
}

module.exports = {
  requestPermissionEntriesFromText,
  readRequestPermissionEntries,
  readRequestPermissionNames,
};

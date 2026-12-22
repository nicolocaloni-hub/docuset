import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldError } from './checks';

test('codice fiscale e IBAN: passa quello giusto, segnala una lettera sbagliata', () => {
  assert.equal(fieldError('cf', 'rssmra85t10a562s'), null);
  assert.ok(fieldError('cf', 'RSSMRA85T10A562T'));
  assert.equal(fieldError('cf', 'non ce l’ho'), null);
  assert.equal(fieldError('iban', 'IT60 X054 2811 1010 0000 0123 456'), null);
  assert.equal(fieldError('iban', 'DE89370400440532013000'), null);
  assert.ok(fieldError('iban', 'IT60 X054 2811 1010 0000 0123 457'));
  assert.equal(fieldError('nome', 'Anna'), null);
});

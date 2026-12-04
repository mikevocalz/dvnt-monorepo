import test from "node:test";
import assert from "node:assert/strict";
import { editorialAccounts } from "@dvnt/editorial/accounts";
import { editorialPreviewCopy, editorialPreviewInputForHandle, editorialTemplatePreviewInputs } from "./preview-fixtures.ts";

const bannedPhrases = ["game changer", "deep dive", "delve into", "unlock the power", "in today's fast-paced world"];

test("editorial preview fixtures cover every account exactly once", () => {
  assert.equal(editorialTemplatePreviewInputs.length, 8);
  for (const account of editorialAccounts) {
    assert.ok(editorialPreviewCopy[account.handle], account.handle);
    assert.equal(editorialTemplatePreviewInputs.filter((input) => input.account.handle === account.handle).length, 1);
  }
});

test("editorial preview fixtures are complete and distinct", () => {
  const copyByField = {
    headline: new Set<string>(),
    summary: new Set<string>(),
    caption: new Set<string>(),
    kicker: new Set<string>(),
    altText: new Set<string>(),
  };
  for (const input of editorialTemplatePreviewInputs) {
    for (const value of [input.headline, input.summary, input.caption, input.kicker, input.dateLabel, input.altText]) {
      assert.ok(typeof value === "string" && value.trim().length > 0);
    }
    copyByField.headline.add(input.headline);
    copyByField.summary.add(input.summary);
    copyByField.caption.add(input.caption ?? "");
    copyByField.kicker.add(input.kicker);
    copyByField.altText.add(input.altText);
  }
  for (const [field, values] of Object.entries(copyByField)) {
    assert.equal(values.size, 8, `${field} copy is not distinct`);
  }
});

test("editorial preview fixtures avoid banned filler phrases", () => {
  const copy = JSON.stringify(editorialPreviewCopy).toLowerCase();
  const accountBannedPhrases = editorialAccounts.flatMap((account) => account.bannedPhrases);
  for (const phrase of [...bannedPhrases, ...accountBannedPhrases]) {
    assert.equal(copy.includes(phrase.toLowerCase()), false, phrase);
  }
});

test("cosmic fixture preserves the entertainment disclosure", () => {
  const cosmic = editorialPreviewCopy["@dvntcosmic"];
  assert.match(`${cosmic.summary} ${cosmic.caption}`, /astrology for entertainment/i);
});

test("handle helper joins copy with the matching account config", () => {
  for (const account of editorialAccounts) {
    const input = editorialPreviewInputForHandle(account.handle);
    assert.equal(input.account, account);
    assert.equal(input.headline, editorialPreviewCopy[account.handle].headline);
    assert.equal(input.summary, editorialPreviewCopy[account.handle].summary);
    assert.equal(input.caption, editorialPreviewCopy[account.handle].caption);
    assert.equal(input.kicker, editorialPreviewCopy[account.handle].kicker);
    assert.equal(input.dateLabel, editorialPreviewCopy[account.handle].dateLabel);
    assert.equal(input.altText, editorialPreviewCopy[account.handle].altText);
  }
});

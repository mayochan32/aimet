import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  billsCacheWrites,
  claudeCostUsd,
  costUsd,
  copilotCostUsd,
  hasLongContextSurcharge,
  pricingTable,
} from '../dist/pricing.js';

const usage = (overrides = {}) => ({
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, ...overrides,
});

test('pricing: current Claude 5 and corrected Opus 4 rates match official pricing', () => {
  const prices = pricingTable();
  assert.deepEqual(prices['claude-fable-5'], [10, 50, 1, 12.5]);
  assert.deepEqual(prices['claude-mythos-5'], [10, 50, 1, 12.5]);
  assert.deepEqual(prices['claude-opus-5'], [5, 25, 0.5, 6.25]);
  assert.deepEqual(prices['claude-sonnet-5'], [2, 10, 0.2, 2.5]);
  assert.deepEqual(prices['claude-opus-4-8'], [5, 25, 0.5, 6.25]);
  assert.equal(costUsd('claude-sonnet-5', usage({ input: 1_000_000 })), 2);
  assert.equal(costUsd('claude-opus-5-20260724', usage({ output: 1_000_000 })), 25);
});

test('pricing: GPT-5.4 through GPT-5.6 use current exact model rates', () => {
  assert.equal(costUsd('gpt-5.4-mini', usage({ input: 1_000_000 })), 0.75);
  assert.equal(costUsd('gpt-5.4', usage({ output: 1_000_000 })), 15);
  assert.equal(costUsd('gpt-5.5', usage({ input: 100_000 })), 0.5);
  assert.equal(costUsd('gpt-5.6', usage({ output: 1_000_000 })), 30);
  assert.equal(costUsd('gpt-5.6-sol', usage({ input: 100_000 })), 0.5);
  assert.equal(costUsd('gpt-5.6-terra', usage({ input: 100_000 })), 0.2);
  assert.equal(costUsd('gpt-5.6-luna', usage({ input: 100_000 })), 0.02);
  assert.equal(costUsd('gpt-5.6-cyber', usage({ output: 1_000_000 })), 75);
  assert.equal(billsCacheWrites('gpt-5.6-sol'), true);
  assert.equal(costUsd('gpt-5.6-sol', usage({ cacheWrite: 100_000 })), 0.625);
});

test('pricing: deprecated GPT-5.1 Codex variants retain their official historical rates', () => {
  assert.deepEqual(pricingTable()['gpt-5.1-codex-max'], [1.25, 10, 0.125, 0]);
  assert.deepEqual(pricingTable()['gpt-5.1-codex-mini'], [0.25, 2, 0.025, 0]);
  assert.equal(costUsd('gpt-5.1-codex-max', usage({ input: 1_000_000 })), 1.25);
  assert.equal(costUsd('gpt-5.1-codex-mini', usage({ output: 1_000_000 })), 2);
  assert.equal(
    costUsd('gpt-5.1-codex-max-20251119', usage({ cacheRead: 1_000_000 })),
    0.125
  );
  assert.equal(costUsd('gpt-5.1-codex-max-plus', usage({ input: 1_000 })), null);
});

test('pricing: long-context requests apply official input and output multipliers', () => {
  assert.equal(hasLongContextSurcharge('gpt-5.6-terra'), true);
  assert.equal(
    costUsd('gpt-5.6-terra', usage({ input: 273_000, output: 1_000 })),
    (273_000 * 2 * 2 + 1_000 * 12 * 1.5) / 1e6
  );
  assert.equal(
    costUsd('gpt-5.6-terra', usage({ input: 272_000, output: 1_000 })),
    (272_000 * 2 + 1_000 * 12) / 1e6
  );
});

test('pricing: an unknown future model never inherits an older built-in family rate', () => {
  assert.equal(costUsd('gpt-5.7', usage({ input: 1000 })), null);
  assert.equal(costUsd('claude-opus-4-9', usage({ input: 1000 })), null);
});

test('pricing: GPT-6, dated GPT-5 nano, and separate Copilot rates', () => {
  assert.deepEqual(pricingTable()['gpt-6-astra'], [10, 50, 1, 12.5]);
  assert.equal(costUsd('gpt-5-nano-2025-08-07', usage({ input: 1_000_000 })), 0.05);
  assert.equal(costUsd('gpt-6-astra', usage({ input: 273_000, output: 1_000 })),
    (273_000 * 10 * 2 + 1_000 * 50 * 1.5) / 1e6);
  assert.equal(copilotCostUsd('gpt-5.2-codex', usage({ input: 1_000_000 })), 1.75);
  assert.equal(copilotCostUsd('gpt-6-astra', usage({ input: 1_000_000 })), 20);
  assert.equal(copilotCostUsd('gpt-6-unknown', usage({ input: 1_000 })), null);
});

test('pricing: September models price every token class and dated snapshots', () => {
  const models = [
    ['gpt-6-sol', [2, 10, 0.2, 2.5]],
    ['gpt-6-luna', [0.1, 0.5, 0.01, 0.125]],
    ['gpt-6.1-sol', [2, 10, 0.1, 2.5]],
    ['gpt-6.1-terra', [1, 5, 0.05, 1.25]],
    ['claude-opus-5-5', [4, 20, 0.2, 5]],
    ['claude-opus-5.5', [4, 20, 0.2, 5]],
    ['claude-sonnet-5-5', [2, 10, 0.1, 2.5]],
    ['claude-sonnet-5.5', [2, 10, 0.1, 2.5]],
  ];
  for (const [model, rates] of models) {
    for (const id of [model, `${model}-20261001`]) {
      for (const [i, field] of ['input', 'output', 'cacheRead', 'cacheWrite'].entries()) {
        const tokens = usage({ [field]: 100_000 });
        assert.equal(costUsd(id, tokens), rates[i] / 10, `${id}: ${field}`);
        assert.equal(copilotCostUsd(id, tokens), rates[i] / 10, `Copilot ${id}: ${field}`);
      }
    }
    assert.equal(costUsd(`${model}-future`, usage({ input: 1 })), null);
    assert.equal(copilotCostUsd(`${model}-future`, usage({ input: 1 })), null);
  }
});

test('pricing: new GPT models count cache tokens toward the 272K boundary', () => {
  for (const model of ['gpt-6-sol', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra']) {
    assert.equal(billsCacheWrites(`${model}-20261001`), true);
    assert.equal(hasLongContextSurcharge(`${model}-20261001`), true);
    const [input, output, read, write] = pricingTable()[model];
    for (const price of [costUsd, copilotCostUsd]) {
      assert.equal(price(model, usage({ input: 200_000, cacheRead: 70_000,
        cacheWrite: 2_000, output: 1_000 })),
      (200_000 * input + 70_000 * read + 2_000 * write + 1_000 * output) / 1e6);
      assert.equal(price(model, usage({ input: 200_000, cacheRead: 70_000,
        cacheWrite: 2_001, output: 1_000 })),
      ((200_000 * input + 70_000 * read + 2_001 * write) * 2 + 1_000 * output * 1.5) / 1e6);
    }
  }
  assert.equal(billsCacheWrites('gpt-6.3-sol'), false);
  assert.equal(costUsd('gpt-6.3-sol', usage({ input: 1 })), null);
});

test('pricing: Copilot Grok 4.7 doubles input and output only above 200K', () => {
  assert.equal(copilotCostUsd('grok-4.7', usage({ input: 100_000, cacheRead: 100_000,
    output: 1_000 })), 0.256);
  assert.equal(copilotCostUsd('grok-4.7-20261001', usage({ input: 100_001, cacheRead: 100_000,
    output: 1_000 })), 0.512004);
  assert.equal(costUsd('grok-4.7', usage({ input: 1_000 })), null, 'GitHub rates are not BYOK rates');
});


test('pricing: Haiku 5.5 uses raw prompt length and fivefold rates above 100K', () => {
  for (const model of ['claude-haiku-5-5', 'claude-haiku-5.5', 'claude-haiku-5-5-20261008']) {
    for (const calculate of [costUsd, copilotCostUsd]) {
      const atBoundary = usage({ input: 40_000, cacheRead: 30_000, cacheWrite: 30_000, output: 1_000 });
      const expected = (40_000 * .1 + 30_000 * .01 + 30_000 * .125 + 1_000 * .5) / 1e6;
      assert.equal(calculate(model, atBoundary), expected);
      assert.equal(calculate(model, { ...atBoundary, input: 40_001 }), (expected + .1 / 1e6) * 5);
      assert.equal(calculate(model, { ...atBoundary, cacheWrite: null }), null);
    }
  }
  assert.equal(costUsd('claude-haiku-5-5-future', usage({ input: 1 })), null);
  assert.equal(costUsd('claude-haiku-5-5', usage(), { promptTokens: null }), null);
});

test('pricing: Sonnet 5.5 cache reads and Copilot Gemini 4 Argon standard pricing', () => {
  for (const calculate of [costUsd, copilotCostUsd]) {
    assert.equal(calculate('claude-sonnet-5-5', usage({ cacheRead: 1_000_000 })), .1);
  }
  assert.equal(copilotCostUsd('gemini-4-argon', usage({ input: 100_000, cacheRead: 200_000, output: 10_000 })), .64);
  assert.equal(costUsd('gemini-4-argon', usage({ input: 1 })), null, 'Copilot pricing is not a BYOK rate');
});


test('pricing: GPT-6.2 and Claude 5.2 price each category and exact snapshots', () => {
  const models = [
    ['gpt-6.2-astra', [8, 40, .4, 10], true],
    ['gpt-6.2-sol', [2, 10, .1, 2.5], true],
    ['claude-fable-5-2', [8, 40, .2, 10], true],
    ['claude-fable-5.2', [8, 40, .2, 10], true],
    ['claude-mythos-5-2', [8, 40, .2, 10], false],
    ['claude-mythos-5.2', [8, 40, .2, 10], false],
  ];
  for (const [model, rates, inCopilot] of models) {
    for (const id of [model, `${model}-20261117`]) {
      for (const [i, field] of ['input', 'output', 'cacheRead', 'cacheWrite'].entries()) {
        const tokens = usage({ [field]: 100_000 });
        assert.equal(costUsd(id, tokens), rates[i] / 10, `${id}: ${field}`);
        assert.equal(copilotCostUsd(id, tokens), inCopilot ? rates[i] / 10 : null);
      }
    }
    assert.equal(costUsd(`${model}-future`, usage({ input: 1 })), null);
  }
  for (const model of ['claude-fable-5-2', 'claude-fable-5.2', 'claude-mythos-5-2', 'claude-mythos-5.2']) {
    const tokens = usage({ input: 100_000, output: 1_000, cacheRead: 50_000, cacheWrite: 10_000 });
    const standard = .95;
    assert.deepEqual(claudeCostUsd(`${model}-20261117`, tokens, 'standard'), { cost: standard, estimated: false });
    assert.deepEqual(claudeCostUsd(`${model}-20261117`, tokens, 'fast'), { cost: standard * 2, estimated: false });
    assert.deepEqual(claudeCostUsd(model, tokens, undefined), { cost: standard, estimated: true });
  }
});

test('pricing: Copilot Gemini and MAI rates do not leak into provider-side BYOK', () => {
  const models = [
    ['gemini-4-carbon', [4, 20, .2, 0]],
    ['gemini-4-hydrogen', [1.5, 7.5, .075, 0]],
    ['gemini-4-neon', [3, 15, .15, 0]],
    ['mai-code-2', [.5, 2.5, .025, 0]],
    ['mai-code-2-flash', [.05, .25, .005, 0]],
  ];
  for (const [model, rates] of models) {
    for (const id of [model, `${model}-20261117`]) {
      for (const [i, field] of ['input', 'output', 'cacheRead', 'cacheWrite'].entries()) {
        const tokens = usage({ [field]: 100_000 });
        assert.equal(copilotCostUsd(id, tokens), rates[i] / 10);
        assert.equal(costUsd(id, tokens), null);
      }
    }
    assert.equal(copilotCostUsd(`${model}-future`, usage({ input: 1 })), null);
    assert.equal(copilotCostUsd(model, usage({ input: null, output: 1 })), null);
  }
  assert.equal(costUsd('codex-auto-review', usage({ input: 1 })), null);
  assert.equal(costUsd('codex-auto-review', usage()), 0);
});

test('pricing: GPT-5.6 Cyber never invents an unpublished long-context rate', () => {
  assert.equal(hasLongContextSurcharge('gpt-5.6-cyber'), false);
  assert.equal(costUsd('gpt-5.6-cyber', usage({ input: 272_000 })), 3.4);
  assert.equal(costUsd('gpt-5.6-cyber-20261105', usage({ input: 272_001 })), null);
  assert.equal(costUsd('gpt-5.6-cyber', usage({ input: 272_001 }),
    { applyLongContextSurcharge: false }), null);
});

test('pricing: expired promotions update API aliases without changing Copilot GPT prices', () => {
  const fields = ['input', 'output', 'cacheRead', 'cacheWrite'];
  for (const id of ['gpt-5.6-sol', 'gpt-5.6', 'gpt-5.6-sol-20260801', 'gpt-5.6-20260801']) {
    for (const [i, field] of fields.entries()) {
      assert.equal(costUsd(id, usage({ [field]: 100_000 })), [5, 30, .5, 6.25][i] / 10);
      assert.equal(copilotCostUsd(id, usage({ [field]: 100_000 })), [4, 20, .4, 5][i] / 10);
    }
    const boundary = usage({ input: 200_000, cacheRead: 70_000, cacheWrite: 2_000, output: 1_000 });
    assert.equal(costUsd(id, boundary), 1.0775);
    assert.ok(Math.abs(costUsd(id, { ...boundary, cacheWrite: 2_001 }) - 2.1400125) < 1e-12);
  }
  for (const id of ['gemini-4-argon', 'gemini-4-carbon', 'gemini-4-carbon-20261117']) {
    assert.equal(copilotCostUsd(id, usage({ input: 100_000, cacheRead: 200_000, output: 10_000 })), .64);
    assert.equal(costUsd(id, usage({ input: 1 })), null);
  }
});

test('pricing: December 2026 models match all token categories and dated snapshots', () => {
  for (const [model, rates] of [
    ['gpt-6.3-astra', [8, 40, .4, 10]],
    ['claude-opus-5-6', [4, 20, .2, 5]],
    ['claude-opus-5.6', [4, 20, .2, 5]],
    ['claude-sonnet-5-6', [2, 10, .1, 2.5]],
    ['claude-sonnet-5.6', [2, 10, .1, 2.5]],
  ]) {
    for (const id of [model, model + '-20261221']) {
      for (const [i, field] of ['input', 'output', 'cacheRead', 'cacheWrite'].entries()) {
        for (const calculate of [costUsd, copilotCostUsd]) {
          assert.equal(calculate(id, usage({ [field]: 100_000 })), rates[i] / 10);
        }
      }
    }
    assert.equal(costUsd(model + '-future', usage({ input: 1 })), null);
    assert.equal(copilotCostUsd(model + '-future', usage({ input: 1 })), null);
  }
});

test('pricing: Opus 5.6 unknown/provider-specific fast mode is not priced as ordinary fast', () => {
  for (const model of ['claude-opus-5-6', 'claude-opus-5.6', 'claude-opus-5-6-20261221']) {
    const tokens = usage({ input: 100_000, output: 1_000 });
    assert.deepEqual(claudeCostUsd(model, tokens, 'standard'), { cost: .42, estimated: false });
    assert.deepEqual(claudeCostUsd(model, tokens, 'fast'), { cost: null, estimated: true });
    assert.deepEqual(claudeCostUsd(model, tokens, undefined), { cost: .42, estimated: true });
  }
});

test('pricing: Gemini Helium and Kimi K3.1 Pro are Copilot-only, old rates retained', () => {
  for (const [model, rates] of [
    ['gemini-helium', [1.5, 7.5, .075, 0]],
    ['kimi-k3.1-pro', [2, 10, .2, 0]],
    ['kimi-k3', [3, 15, .3, 0]],
  ]) {
    for (const [i, field] of ['input', 'output', 'cacheRead', 'cacheWrite'].entries()) {
      assert.equal(copilotCostUsd(model, usage({ [field]: 100_000 })), rates[i] / 10);
    }
    assert.equal(costUsd(model, usage({ input: 1000 })), null);
    assert.equal(copilotCostUsd(model + '-future', usage({ input: 1000 })), null);
  }
});

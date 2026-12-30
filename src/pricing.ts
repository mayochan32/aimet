import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import type { TokenUsage } from './types.js';

/**
 * USD per 1M tokens: [input, output, cacheRead, cacheWrite].
 * Overridable via ~/.aimet/pricing.json (same shape, merged over defaults).
 * Built-ins match exact model IDs or dated snapshots. User overrides match by
 * prefix, with the longest matching key taking precedence.
 */
const DEFAULT_PRICING: Record<string, [number, number, number, number]> = {
  // Anthropic (official pricing checked 2026-11-19)
  'claude-fable-5-2': [8, 40, 0.2, 10],
  'claude-fable-5.2': [8, 40, 0.2, 10],
  'claude-mythos-5-2': [8, 40, 0.2, 10],
  'claude-mythos-5.2': [8, 40, 0.2, 10],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-haiku-5.5': [0.1, 0.5, 0.01, 0.125],
  'claude-fable-5-1': [10, 50, 0.25, 12.5],
  'claude-fable-5.1': [10, 50, 0.25, 12.5],
  'claude-mythos-5-1': [10, 50, 0.25, 12.5],
  'claude-mythos-5.1': [10, 50, 0.25, 12.5],
  'claude-fable-5': [10, 50, 1, 12.5],
  'claude-mythos-5': [10, 50, 1, 12.5],
  'claude-opus-5-6': [4, 20, 0.2, 5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-opus-5.6': [4, 20, 0.2, 5],
  'claude-opus-5.5': [4, 20, 0.2, 5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
  'claude-sonnet-5-6': [2, 10, 0.1, 2.5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-sonnet-5.6': [2, 10, 0.1, 2.5],
  'claude-sonnet-5.5': [2, 10, 0.1, 2.5],
  'claude-sonnet-5': [2, 10, 0.2, 2.5],
  'claude-opus-4-8': [5, 25, 0.5, 6.25],
  'claude-opus-4.8': [5, 25, 0.5, 6.25], // Copilot resolvedModel spelling
  'claude-opus-4-7': [5, 25, 0.5, 6.25],
  'claude-opus-4.7': [5, 25, 0.5, 6.25],
  'claude-opus-4-6': [5, 25, 0.5, 6.25],
  'claude-opus-4.6': [5, 25, 0.5, 6.25],
  'claude-opus-4-5': [5, 25, 0.5, 6.25],
  'claude-opus-4.5': [5, 25, 0.5, 6.25],
  'claude-opus-4-1': [15, 75, 1.5, 18.75],
  'claude-opus-4.1': [15, 75, 1.5, 18.75],
  'claude-opus-4': [15, 75, 1.5, 18.75],
  'claude-sonnet-4-6': [3, 15, 0.3, 3.75],
  'claude-sonnet-4.6': [3, 15, 0.3, 3.75], // Copilot resolvedModel spelling
  'claude-sonnet-4-5': [3, 15, 0.3, 3.75],
  'claude-sonnet-4.5': [3, 15, 0.3, 3.75],
  'claude-sonnet-4': [3, 15, 0.3, 3.75],
  'claude-haiku-4-5': [1, 5, 0.1, 1.25],
  'claude-haiku-4.5': [1, 5, 0.1, 1.25], // Copilot resolvedModel spelling
  'claude-haiku-4': [1, 5, 0.1, 1.25],
  'claude-3-5-haiku': [0.8, 4, 0.08, 1],
  // OpenAI. GPT-5.6/6 writes use 30-minute baseline rates (1.25x input).
  // 12-hour writes cost 2.5x input, but supported rollout/OTel logs omit TTL.
  // Do not treat this baseline estimate as observed cache lifetime.
  'gpt-6.3-astra': [8, 40, 0.4, 10],
  'gpt-6.2-astra': [8, 40, 0.4, 10],
  'gpt-6.2-sol': [2, 10, 0.1, 2.5],
  'gpt-6-astra': [10, 50, 1, 12.5],
  'gpt-6-sol': [2, 10, 0.2, 2.5],
  'gpt-6-luna': [0.1, 0.5, 0.01, 0.125],
  'gpt-6.1-sol': [2, 10, 0.1, 2.5],
  'gpt-6.1-terra': [1, 5, 0.05, 1.25],
  'gpt-5.6-cyber': [12.5, 75, 1.25, 15.625],
  'gpt-5.6-terra': [2, 12, 0.2, 2.5],
  'gpt-5.6-luna': [0.2, 1.2, 0.02, 0.25],
  'gpt-5.6-sol': [5, 30, 0.5, 6.25],
  'gpt-5.6': [5, 30, 0.5, 6.25], // alias for GPT-5.6 Sol (API promotion ended)
  'gpt-5.5-pro': [30, 180, 30, 0], // no cached-input discount
  'gpt-5.5': [5, 30, 0.5, 0],
  'gpt-5.4-pro': [30, 180, 30, 0], // no cached-input discount
  'gpt-5.4-mini': [0.75, 4.5, 0.075, 0],
  'gpt-5.4-nano': [0.2, 1.25, 0.02, 0],
  'gpt-5.4': [2.5, 15, 0.25, 0],
  'gpt-5.3-codex': [1.75, 14, 0.175, 0],
  'gpt-5.3': [1.75, 14, 0.175, 0],
  'gpt-5.2-codex': [1.75, 14, 0.175, 0],
  'gpt-5.1-codex-mini': [0.25, 2, 0.025, 0],
  'gpt-5.1-codex-max': [1.25, 10, 0.125, 0],
  'gpt-5.1-codex': [1.25, 10, 0.125, 0],
  'gpt-5-codex': [1.25, 10, 0.125, 0],
  'gpt-5.2': [1.75, 14, 0.175, 0],
  'gpt-5.1': [1.25, 10, 0.125, 0],
  'gpt-5-mini': [0.25, 2, 0.025, 0],
  'gpt-5-nano': [0.05, 0.4, 0.005, 0],
  'gpt-5': [1.25, 10, 0.125, 0],
  'o4-mini': [1.1, 4.4, 0.275, 0],
};

/** GitHub-hosted Copilot token prices, distinct from provider-side BYOK prices. */
const COPILOT_PRICING: Record<string, [number, number, number, number]> = {
  'gpt-6.3-astra': [8, 40, 0.4, 10],
  'gpt-6.2-astra': [8, 40, 0.4, 10],
  'gpt-6.2-sol': [2, 10, 0.1, 2.5],
  'claude-fable-5-2': [8, 40, 0.2, 10],
  // Historical Copilot logs remain calculable after a model leaves the current catalog.
  'gpt-5': [1.25, 10, 0.125, 0],
  'gpt-5.2': [1.75, 14, 0.175, 0],
  'gpt-5.2-codex': [1.75, 14, 0.175, 0],
  'gpt-5.1': [1.25, 10, 0.125, 0],
  'gpt-5.1-codex': [1.25, 10, 0.125, 0],
  'gpt-5.1-codex-max': [1.25, 10, 0.125, 0],
  'gpt-5.1-codex-mini': [0.25, 2, 0.025, 0],
  'gpt-5-codex': [1.25, 10, 0.125, 0],
  'gpt-5-mini': [0.25, 2, 0.025, 0],
  'gpt-5.3-codex': [1.75, 14, 0.175, 0],
  'gpt-5.4': [2.5, 15, 0.25, 0],
  'gpt-5.4-mini': [0.75, 4.5, 0.075, 0],
  'gpt-5.4-nano': [0.2, 1.25, 0.02, 0],
  'gpt-5.5': [5, 30, 0.5, 0],
  'gpt-5.6-sol': [4, 20, 0.4, 5],
  'gpt-5.6': [4, 20, 0.4, 5],
  'gpt-5.6-terra': [2, 12, 0.2, 2.5],
  'gpt-5.6-luna': [0.2, 1.2, 0.02, 0.25],
  'gpt-6-astra': [10, 50, 1, 12.5],
  'gpt-6-sol': [2, 10, 0.2, 2.5],
  'gpt-6-luna': [0.1, 0.5, 0.01, 0.125],
  'gpt-6.1-sol': [2, 10, 0.1, 2.5],
  'gpt-6.1-terra': [1, 5, 0.05, 1.25],
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-haiku-4-5': [1, 5, 0.1, 1.25],
  'claude-sonnet-4': [3, 15, 0.3, 3.75],
  'claude-sonnet-4-6': [3, 15, 0.3, 3.75],
  'claude-opus-4-7': [5, 25, 0.5, 6.25],
  'claude-opus-4-8': [5, 25, 0.5, 6.25],
  'claude-opus-4-8-fast': [10, 50, 1, 12.5],
  'claude-opus-4-8-fast-mode': [10, 50, 1, 12.5],
  'claude-opus-5-6': [4, 20, 0.2, 5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
  'claude-sonnet-5-6': [2, 10, 0.1, 2.5],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-sonnet-5': [2, 10, 0.2, 2.5],
  'claude-fable-5': [10, 50, 1, 12.5],
  'claude-fable-5-1': [10, 50, 0.25, 12.5],
  'gemini-3.5-flash': [1.5, 9, 0.15, 0],
  'gemini-3.6-flash': [0.75, 3.75, 0.075, 0],
  'gemini-3.7-flash': [0.75, 3.75, 0.075, 0],
  // GitHub standard rates after the 2026-12-01 promotion end.
  'gemini-4-argon': [4, 20, 0.2, 0],
  'gemini-4-carbon': [4, 20, 0.2, 0],
  'gemini-helium': [1.5, 7.5, 0.075, 0],
  'gemini-4-hydrogen': [1.5, 7.5, 0.075, 0],
  'gemini-4-neon': [3, 15, 0.15, 0],
  'gemini-3.8-flash': [0.75, 3.75, 0.075, 0],
  'mai-code-1.1-flash': [0.2, 1.2, 0.02, 0],
  'mai-code-2': [0.5, 2.5, 0.025, 0], // Promotion until 2027-05-17.
  'mai-code-2-flash': [0.05, 0.25, 0.005, 0], // Promotion until 2027-05-17.
  'grok-4.5': [2, 6, 0.5, 0],
  'grok-4.6': [2, 6, 0.5, 0],
  'grok-4.7': [2, 6, 0.5, 0],
  'kimi-k2.7-code': [0.95, 4, 0.19, 0],
  'kimi-k3.1-pro': [2, 10, 0.2, 0],
  'kimi-k3': [3, 15, 0.3, 0],
};

let cached: Record<string, [number, number, number, number]> | null = null;
let userPrefixes = new Set<string>();

const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/** A valid entry is [input, output, cacheRead, cacheWrite] of 4 finite, non-negative numbers. */
function isValidRate(v: unknown): v is [number, number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0)
  );
}

export function pricingTable(): Record<string, [number, number, number, number]> {
  if (cached) return cached;
  cached = { ...DEFAULT_PRICING };
  const userFile = join(homedir(), '.aimet', 'pricing.json');
  if (existsSync(userFile)) {
    try {
      const user = JSON.parse(readFileSync(userFile, 'utf8')) as Record<string, unknown>;
      if (user === null || typeof user !== 'object' || Array.isArray(user)) {
        throw new Error('pricing.json must be a JSON object');
      }
      // Only accept well-formed entries; skip (and warn about) anything invalid
      // rather than letting a typo produce NaN costs.
      for (const [model, rate] of Object.entries(user)) {
        if (BLOCKED_KEYS.has(model)) continue;
        if (isValidRate(rate)) {
          cached[model] = rate;
          userPrefixes.add(model);
        }
        else console.error(`aimet: ignoring invalid pricing for "${model}" in ${userFile}`);
      }
    } catch (e) {
      console.error(`aimet: ignoring malformed ${userFile} (${(e as Error).message})`);
    }
  }
  return cached;
}

/**
 * Built-in prices match a canonical model id or its dated snapshot only.
 * This prevents a future gpt-5.7 from silently inheriting the gpt-5 rate.
 * User entries intentionally retain documented prefix matching semantics.
 */
function matchesPrice(model: string, key: string): boolean {
  if (model === key) return true;
  if (userPrefixes.has(key)) return model.startsWith(key);
  return model.startsWith(`${key}-20`);
}

function pricingKey(model: string): string | null {
  const key = Object.keys(pricingTable())
    .filter((candidate) => matchesPrice(model, candidate))
    .sort((a, b) => b.length - a.length)[0];
  return key ?? null;
}

/** Billing conditions belong to the built-in model, independently of price overrides. */
function builtinModelKey(model: string): string | null {
  return Object.keys(DEFAULT_PRICING)
    .filter((key) => model === key || model.startsWith(`${key}-20`))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

const CLAUDE_FAST_MODELS = new Set([
  'claude-fable-5-2', 'claude-fable-5.2', 'claude-mythos-5-2', 'claude-mythos-5.2',
  'claude-opus-5-5', 'claude-opus-5.5', 'claude-opus-5',
  'claude-opus-4-8', 'claude-opus-4.8',
]);

/** Response usage.speed is authoritative; requested speed is not evidence of billing. */
export function claudeCostUsd(
  model: string, tokens: TokenUsage, speed: unknown,
  options: { promptTokens?: number | null } = {}
): { cost: number | null; estimated: boolean } {
  const key = builtinModelKey(model) ?? '';
  const supportsFast = CLAUDE_FAST_MODELS.has(key);
  // Opus 5.6 fast pricing is provider-dependent (Google Cloud only). The
  // supported logs do not establish the provider and billed fast tier.
  const providerFast = key === 'claude-opus-5-6' || key === 'claude-opus-5.6';
  const base = costUsd(model, tokens, options);
  if (speed === 'standard') return { cost: base, estimated: false };
  if (speed === 'fast') {
    // Never invent a premium for an unsupported or unknown model.
    return { cost: supportsFast && base !== null ? base * 2 : null, estimated: !supportsFast };
  }
  // Older logs may lack speed; keep standard-equivalent cost visibly estimated
  // for models that can use fast mode, or whenever an unknown speed was recorded.
  return { cost: base, estimated: supportsFast || providerFast || (speed !== undefined && speed !== null) };
}

const LONG_CONTEXT_MODELS = new Set([
  'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol',
  'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra',
  'gpt-5.4', 'gpt-5.4-pro',
  'gpt-5.5', 'gpt-5.5-pro',
  'gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
]);

export function isHaiku55(model: string): boolean {
  return ['claude-haiku-5-5', 'claude-haiku-5.5'].includes(builtinModelKey(model) ?? '');
}

/** Models whose requests above 272K input tokens use 2x input / 1.5x output. */
export function hasLongContextSurcharge(model: string): boolean {
  const key = builtinModelKey(model);
  return key !== null && LONG_CONTEXT_MODELS.has(key);
}

/** Supported GPT-5.6 and GPT-6 models bill explicit cache-write input tokens. */
export function billsCacheWrites(model: string): boolean {
  const key = builtinModelKey(model);
  return key !== null && (key.startsWith('gpt-5.6') ||
    ['gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra',
      'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol'].includes(key));
}

/** API-equivalent cost in USD, or null when a non-zero usage model is unknown. */
export function costUsd(
  model: string,
  t: TokenUsage,
  options: { applyLongContextSurcharge?: boolean; promptTokens?: number | null } = {}
): number | null {
  if (isHaiku55(model) && options.promptTokens === null) return null;
  // A request that failed before billing can retain a routing id such as
  // "copilot/auto", which intentionally has no price-table entry. When every
  // priced field is explicitly measured as zero, the cost is exactly $0 for
  // every possible unit price. Keep this strict: null means "not recorded"
  // and must not be converted into measured zero by this shortcut.
  if (t.input === 0 && t.output === 0 && t.cacheRead === 0 && t.cacheWrite === 0) {
    return 0;
  }
  const table = pricingTable();
  const key = pricingKey(model);
  if (!key) return null;
  const [inP, outP, crP, cwP] = table[key];
  // Raw prompt length must precede the Claude one-hour write cost conversion.
  const haiku = isHaiku55(model);
  const completePrompt = t.input !== null && t.cacheRead !== null && t.cacheWrite !== null;
  const pricedInput = options.promptTokens !== undefined ? options.promptTokens
    : completePrompt || !haiku ? (t.input ?? 0) + (t.cacheRead ?? 0) + (t.cacheWrite ?? 0) : null;
  if (haiku && (pricedInput === null || t.output === null)) return null;
  // The official table has no long-context rate for GPT-5.6 Cyber.
  // A general GPT multiplier is not evidence of this model's price.
  if (builtinModelKey(model) === 'gpt-5.6-cyber' && pricedInput !== null && pricedInput > 272_000) {
    return null;
  }
  const longContext = options.applyLongContextSurcharge !== false &&
    hasLongContextSurcharge(model) && pricedInput !== null && pricedInput > 272_000;
  const haikuLong = haiku && pricedInput !== null && pricedInput > 100_000;
  const inputMultiplier = haikuLong ? 5 : longContext ? 2 : 1;
  const outputMultiplier = haikuLong ? 5 : longContext ? 1.5 : 1;
  // null token fields mean "not recorded by the log" -> contribute 0 here.
  return (
    (((t.input ?? 0) * inP +
      (t.cacheRead ?? 0) * crP +
      (t.cacheWrite ?? 0) * cwP) * inputMultiplier +
      (t.output ?? 0) * outP * outputMultiplier) /
    1e6
  );
}

/** Estimate GitHub AI-credit value when the recorded credit count is absent. */
export function copilotCostUsd(model: string, t: TokenUsage): number | null {
  if (t.input === 0 && t.output === 0 && t.cacheRead === 0 && t.cacheWrite === 0) return 0;
  const normalized = model.toLowerCase().replace(/claude-(haiku|sonnet|opus|fable)-(4|5)\.(\d+)/, 'claude-$1-$2-$3');
  const key = Object.keys(COPILOT_PRICING)
    .filter((candidate) => normalized === candidate || normalized.startsWith(`${candidate}-20`))
    .sort((a, b) => b.length - a.length)[0];
  if (!key || t.input === null || t.output === null || t.cacheRead === null) return null;
  const [inputRate, outputRate, cacheReadRate, cacheWriteRate] = COPILOT_PRICING[key];
  // Legacy debug/chat logs omit cache writes. Their API-equivalent fallback is
  // explicitly estimated; an OTel row with measured writes uses that count.
  const haiku = key === 'claude-haiku-5-5';
  if (haiku && t.cacheWrite === null) return null;
  const threshold = haiku ? 100_000 : key === 'gpt-5.6-luna' || key === 'grok-4.5' || key === 'grok-4.6' || key === 'grok-4.7'
    ? 200_000
    : ['gpt-5.4', 'gpt-5.5', 'gpt-5.6', 'gpt-5.6-sol', 'gpt-5.6-terra',
      'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6.1-sol', 'gpt-6.1-terra',
      'gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.2-sol']
      .includes(key) ? 272_000 : Infinity;
  const longContext = t.input + t.cacheRead + (t.cacheWrite ?? 0) > threshold;
  const inputMultiplier = longContext ? (haiku ? 5 : 2) : 1;
  const outputMultiplier = longContext ? (haiku ? 5 : key.startsWith('grok-') ? 2 : 1.5) : 1;
  return ((t.input * inputRate + t.cacheRead * cacheReadRate +
    (t.cacheWrite ?? 0) * cacheWriteRate) * inputMultiplier +
    t.output * outputRate * outputMultiplier) / 1e6;
}

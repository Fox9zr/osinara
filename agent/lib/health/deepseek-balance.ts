/**
 * DeepSeek account balance.
 *
 * Exports:
 * - `DeepSeekBalance`: availability, USD and CNY amounts, and their sum in USD.
 * - `readDeepSeekBalance`: `GET /user/balance`, or null when unreadable or not DeepSeek.
 * - `readConfiguredDeepSeekBalance`: the production reader from the model provider config.
 * - `formatDeepSeekBalance`: the digest or alert line, marked as a warning when the bot is at risk.
 *
 * Key constructs:
 * - The balance is the authoritative spend signal: it counts every process using the key,
 *   including evaluation runs outside the bot, which the bot's own usage logs never see.
 * - Only an installation whose model goes to api.deepseek.com asks; the call never throws,
 *   because the digest and the low-balance alert exist to arrive.
 * - Ported from artkruglov/homka (Apache-2.0) on 26 сентября 2026.
 */
import { modelProviderConfig } from "../model-provider-config.js";

const DEEPSEEK_BALANCE_URL = "https://api.deepseek.com/user/balance";
const DEEPSEEK_BALANCE_TIMEOUT_MS = 10_000;
/** `BALANCE_CNY_TO_USD_RATE`: one CNY in USD for the DeepSeek account total (Mia fork, 28 November 2026). Default ≈ 7,1 ¥ per $. */
const DEFAULT_CNY_TO_USD_RATE = 0.14;

export interface DeepSeekBalance {
  readonly available: boolean;
  /** USD plus CNY converted at the configured rate. */
  readonly totalUsd: number;
  /** Absent when a caller only knows the total. */
  readonly usd?: number;
  readonly cny?: number;
}

function cnyToUsdRate(): number {
  const raw = process.env.BALANCE_CNY_TO_USD_RATE?.trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_CNY_TO_USD_RATE;
}

export interface DeepSeekBalanceInput {
  readonly apiKey: string | undefined;
  readonly baseUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly provider: string;
}

function unreadable(reason: string): null {
  console.error(JSON.stringify({ code: "AGENT_DEEPSEEK_BALANCE_UNREADABLE", reason }));
  return null;
}

export async function readDeepSeekBalance(
  input: DeepSeekBalanceInput,
): Promise<DeepSeekBalance | null> {
  if (input.provider !== "deepseek" || new URL(input.baseUrl).hostname !== "api.deepseek.com")
    return null;
  if (!input.apiKey) return unreadable("missing_api_key");
  try {
    const response = await (input.fetch ?? globalThis.fetch)(DEEPSEEK_BALANCE_URL, {
      headers: { accept: "application/json", authorization: `Bearer ${input.apiKey}` },
      signal: AbortSignal.timeout(DEEPSEEK_BALANCE_TIMEOUT_MS),
    });
    if (!response.ok) return unreadable(`http_${response.status}`);
    const body = (await response.json()) as { balance_infos?: unknown; is_available?: unknown };
    const amount = (currency: string): number =>
      Array.isArray(body.balance_infos)
        ? body.balance_infos
            .filter(
              (entry) =>
                typeof entry === "object" &&
                entry !== null &&
                (entry as { currency?: unknown }).currency === currency &&
                typeof (entry as { total_balance?: unknown }).total_balance === "string",
            )
            .reduce((sum, entry) => sum + Number((entry as { total_balance: string }).total_balance), 0)
        : Number.NaN;
    const usd = amount("USD");
    const cny = amount("CNY");
    if (typeof body.is_available !== "boolean" || !Number.isFinite(usd))
      return unreadable("malformed");
    const safeCny = Number.isFinite(cny) ? cny : 0;
    return {
      available: body.is_available,
      usd,
      cny: safeCny,
      totalUsd: Math.round((usd + safeCny * cnyToUsdRate()) * 100) / 100,
    };
  } catch (error) {
    return unreadable(error instanceof Error ? error.name : "unknown");
  }
}

/** The production reader: the configured provider, its base URL and the model key. */
export async function readConfiguredDeepSeekBalance(): Promise<DeepSeekBalance | null> {
  return await readDeepSeekBalance({
    apiKey: process.env.MODEL_API_KEY,
    baseUrl: modelProviderConfig.agent.transport.baseUrl,
    provider: modelProviderConfig.provider,
  });
}

function cny(value: number): string {
  return `${value.toFixed(2).replace(".", ",")} ¥`;
}

function usd(value: number): string {
  const text = Math.abs(value).toFixed(2).replace(".", ",");
  return `${value < 0 ? "−" : ""}${text} $`;
}

/** `warning` marks the two states in which the bot stops answering soon or already has. */
/** `changeUsd` is today's balance minus yesterday's: negative is spend, positive a top-up. */
export function formatDeepSeekBalance(
  balance: DeepSeekBalance | null,
  thresholdUsd: number,
  changeUsd: number | null = null,
): { text: string; warning: boolean } | null {
  if (balance === null) return null;
  if (!balance.available) {
    return {
      text: `DeepSeek: запросы недоступны, баланс ${usd(balance.totalUsd)}. Бот не может отвечать, пополните счёт.`,
      warning: true,
    };
  }
  const cnyPart = balance.cny ?? 0;
  const breakdown = cnyPart > 0 ? ` (USD ${usd(balance.usd ?? balance.totalUsd - cnyPart * cnyToUsdRate())} + CNY ${cny(cnyPart)} ≈ ${usd(cnyPart * cnyToUsdRate())})` : "";
  if (balance.totalUsd < thresholdUsd) {
    return {
      text: `DeepSeek: баланс ${usd(balance.totalUsd)}${breakdown}, ниже порога ${usd(thresholdUsd)}. Пополните счёт, иначе бот перестанет отвечать.`,
      warning: true,
    };
  }
  const change =
    changeUsd === null
      ? ""
      : changeUsd > 0
        ? `, за сутки +${usd(changeUsd)}`
        : `, за сутки ${usd(changeUsd)}`;
  return { text: `DeepSeek: баланс ${usd(balance.totalUsd)}${change}.`, warning: false };
}

import type { ReporterOptions, ReportSummary, TestData } from './types';

const REDACTED = '[redacted]';

const DEFAULT_PATTERNS = [
  /(?<=\bset-cookie["']?\s*:\s*\[\s*(?:"[^"]*",\s*)*")[^"\r\n]+/gi,
  /(?<=\b(?:authorization|cookie)["']?\s*:[\s[]*["']?)[^"'\s[][^"'\r\n]*/gi,
  /(?<=\bBearer\s+)[\w.~+/-]+=*/g,
  /\beyJ[\w-]+\.[\w-]+(?:\.[\w-]+|\.?$)/g,
  /(?<=:\/\/)[^\s/?#@]+(?=@)/g,
  /(?<="[^"\r\n]*(?:pass(?:word)?|secret|token|api[-_]?key|client_secret)[^"\r\n]*"\s*:\s*")(?:[^"\\\r\n]|\\.)+/gi,
  /(?<=[?&#](?:token|access_token|sig|code|key|password)=)[^&#\s"'<>]+/gi
];

const SECRET_QUERY_PARAMETER = /(?<=[?&#][\w.-]*?(?:token|key|secret|sig|signature|password|credential|session)=)[^&#\s"'<>]+/gi;

const MARKUP_VALUE = /="([^"]*)"|>([^<>]+)(?=<)/g;

function decodeMarkup(text: string): string {
  return text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function encodeMarkup(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function applyRedaction(
  summary: ReportSummary,
  { redact = {}, includeTestCode = true }: Pick<ReporterOptions, 'redact' | 'includeTestCode'> = {}
): ReportSummary {
  if (!redact && includeTestCode) return summary;
  const patterns = redact
    ? [...DEFAULT_PATTERNS, ...(redact.patterns ?? []).map(pattern => (pattern.global ? pattern : new RegExp(pattern, `${pattern.flags}g`)))]
    : [];
  const mask = (text: string): string => patterns.reduce((result, pattern) => result.replace(pattern, REDACTED), text);
  const finish = (text: string): string => (redact && redact.replace ? redact.replace(text) : text);
  const clean = (text: string): string => finish(mask(text));
  const maskQuery = (text: string): string => mask(redact ? text.replace(SECRET_QUERY_PARAMETER, REDACTED) : text);
  const cleanMarkup = (markup: string): string =>
    finish(
      maskQuery(
        markup.replace(MARKUP_VALUE, (match, attribute?: string, text?: string) => {
          const value = attribute ?? text ?? '';
          const decoded = decodeMarkup(value);
          const masked = maskQuery(decoded);
          if (masked === decoded) return match;
          return attribute === undefined ? `>${encodeMarkup(masked)}` : `="${encodeMarkup(masked)}"`;
        })
      )
    );
  const cleanUrl = (url: string) =>
    clean(!redact ? url : redact.keepQuery ? url.replace(SECRET_QUERY_PARAMETER, REDACTED) : url.split(/[?#]/)[0]);
  const cleanTest = (test: TestData): TestData => ({
    ...test,
    displayError: test.displayError && clean(test.displayError),
    attempts: test.attempts?.map(attempt =>
      attempt.error
        ? {
            ...attempt,
            error: {
              ...attempt.error,
              message: attempt.error.message && clean(attempt.error.message),
              stack: attempt.error.stack && clean(attempt.error.stack)
            }
          }
        : attempt
    ),
    businessGoal: test.businessGoal && {
      goal: clean(test.businessGoal.goal),
      persona: test.businessGoal.persona && clean(test.businessGoal.persona)
    },
    steps: test.steps?.map(step => ({ ...step, message: clean(step.message) })),
    code: includeTestCode && test.code ? clean(test.code) : undefined,
    network: test.network?.map(request => ({ ...request, url: cleanUrl(request.url) })),
    consoleErrors: test.consoleErrors?.map(clean),
    failureContext: test.failureContext && {
      url: test.failureContext.url && cleanUrl(test.failureContext.url),
      title: test.failureContext.title && clean(test.failureContext.title),
      probe: test.failureContext.probe?.map(cleanMarkup),
      outline: test.failureContext.outline?.map(line => finish(maskQuery(line))),
      dom: test.failureContext.dom && cleanMarkup(test.failureContext.dom)
    },
    commandLog: test.commandLog?.map(line => finish(maskQuery(line)))
  });
  return {
    ...summary,
    environment: summary.environment && cleanUrl(summary.environment),
    specs: summary.specs.map(spec => ({ ...spec, tests: spec.tests.map(cleanTest) }))
  };
}

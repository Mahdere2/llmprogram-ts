import Handlebars from 'handlebars';
import { Environment, Template } from 'nunjucks';

export type TemplateEngine = 'nunjucks' | 'handlebars';

// Jinja's default tojson sorts keys, spaces separators and escapes HTML-sensitive
// characters even when autoescaping is off. Keep punctuation inside strings intact.
function jsonText(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(jsonText).join(', ') + ']';
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const fields = Object.keys(obj).sort().map(key => JSON.stringify(key) + ': ' + jsonText(obj[key]));
    return '{' + fields.join(', ') + '}';
  }
  return JSON.stringify(value);
}

// Programs carry their templates inline. Do not load other files or change
// the application's global Nunjucks configuration.
const env = new Environment([], { autoescape: false });
env.addFilter('tojson', value => {
  if (value === undefined) throw new Error('tojson requires a defined value');
  return jsonText(value).replace(/[<>&'\u007f-\uffff]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
});
const join = env.getFilter('join');
// An omitted optional list is an empty iterable in Jinja.
env.addFilter('join', (items = [], delimiter, attribute) => join(items, delimiter, attribute));

export function compilePrompt(source: string, engine: TemplateEngine = 'nunjucks'): (context: object) => string {
  if (engine === 'handlebars') return Handlebars.compile(source, { noEscape: true });
  if (engine !== 'nunjucks') throw new Error(`Unknown template_engine: ${engine}`);

  // Jinja removes one trailing newline from the template, never from the input.
  const template = new Template(source.replace(/\r?\n$/, ''), env);
  return context => template.render(context);
}

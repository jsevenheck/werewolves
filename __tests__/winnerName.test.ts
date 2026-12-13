// vue / vue-i18n are dependencies of the ui-vue package only. The root
// typecheck cannot follow vue's type re-exports from here, so the few
// functions used are typed locally.
import * as vueModule from '../ui-vue/node_modules/vue';
import * as serverRenderer from '../ui-vue/node_modules/vue/server-renderer';
import { createI18n } from '../ui-vue/node_modules/vue-i18n';

type SsrApp = { use: (plugin: unknown) => SsrApp };
const { createSSRApp, h } = vueModule as unknown as {
  createSSRApp: (component: { setup: () => () => unknown }) => SsrApp;
  h: (tag: string, text: string) => unknown;
};
const { renderToString } = serverRenderer as unknown as {
  renderToString: (app: SsrApp) => Promise<string>;
};
import { useGameI18n } from '../ui-vue/src/composables/useGameI18n';
import { de } from '../ui-vue/src/i18n/messages/de';
import { en } from '../ui-vue/src/i18n/messages/en';
import type { Winner } from '../core/src/types';

const render = (locale: 'en' | 'de', winner: Pick<Winner, 'team' | 'coWinner'>) => {
  const app = createSSRApp({
    setup() {
      const { winnerName } = useGameI18n();
      return () => h('p', winnerName(winner));
    },
  });
  app.use(createI18n({ legacy: false, locale, messages: { en, de } }));
  return renderToString(app);
};

describe('winnerName', () => {
  test('names a shared village and Lovers win in both languages', async () => {
    expect(await render('en', { team: 'village', coWinner: 'lovers' })).toBe(
      '<p>Village and Lovers</p>'
    );
    expect(await render('de', { team: 'village', coWinner: 'lovers' })).toBe(
      '<p>Dorf und Liebespaar</p>'
    );
  });

  test('names a single winner as before', async () => {
    expect(await render('de', { team: 'lovers' })).toBe('<p>Liebespaar</p>');
  });
});

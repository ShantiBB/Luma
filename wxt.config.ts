import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'wxt'
import { toolbarIcon } from './src/ui/toolbar-icon'

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  imports: false,
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'Luma',
    action: { default_icon: toolbarIcon(true) },
    description: 'Интерактивные субтитры, умная пауза и переходы по фразам на kino.watch и YouTube.',
    permissions: ['storage', 'alarms'],
    host_permissions: [
      'https://api.cognitive.microsofttranslator.com/*',
      'https://freedictionaryapi.com/*',
      'https://api-free.deepl.com/*',
      'https://translation.googleapis.com/*',
      'https://translate.api.cloud.yandex.net/*',
    ],
  },
})

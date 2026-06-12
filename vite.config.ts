import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { recorderApi } from './server/recorder'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    base: './',
    plugins: [tailwindcss(), recorderApi(env.MONGODB_URI ?? '')],
  }
})

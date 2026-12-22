import { defineConfig } from 'vite'
export default defineConfig({
  server: { proxy: { '/api': 'http://127.0.0.1:8732', '/assets/source': 'http://127.0.0.1:8732',
    '^/__jinsha_ai$': {target:'http://127.0.0.1:8787',rewrite:()=>'/',
      headers:{Origin:'https://whywhy-web.github.io'}},
  } },
  build: { manifest:true, rolldownOptions: { output: { codeSplitting: { groups: [
    { name:'icons', test:/node_modules[\\/]lucide-react[\\/]/ },
    { name:'react-ui', test:/node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
    { name:'vendor-maplibre', test:/node_modules[\\/](maplibre-gl|@maplibre)[\\/]/ },
  ] } } } }
})

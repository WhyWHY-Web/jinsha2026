import { getTheme, type ThemeMode } from './theme.ts'

// Canvas and ECharts don't resolve CSS custom properties. Use the same scales in every scene.
export const chartInk='#172326',axisInk='#5a696e',gridLine='#e2e6e2',cursorInk='#b86a14'
export const changeColors=['#c94426','#e0783c','#e8b078','#d7dedb','#6bc2b0','#28947e','#186a58']
export const metricColor={
  ndvi:'#1d7a5f',precip:'#216ca8',temp:'#c95b2b',eei:'#186a58',risk:'#8b4da8',water:'#237d9c',carbon:'#5c8a28'
}
export const tooltipStyle={
  backgroundColor:'#ffffff',borderColor:'#ccd4ce',textStyle:{color:chartInk,fontSize:14,lineHeight:22}
}

export function getChartPalette(theme:ThemeMode=getTheme()){
  if(theme==='dark'){
    const ink='#eef2f4',axis='#8b9ba4',grid='rgba(232,240,244,0.075)',border='rgba(232,240,244,0.16)',cursor='#e8b349'
    return {
      chartInk:ink,axisInk:axis,gridLine:grid,borderColor:border,cursorInk:cursor,
      surfaceBg:'#11161c',softBg:'#161d24',radarArea:['#11161c','#161d24'],
      tooltipStyle:{backgroundColor:'rgba(16,22,28,0.95)',borderColor:border,padding:[10,14],extraCssText:'border-radius:10px;backdrop-filter:blur(10px);',textStyle:{color:ink,fontSize:13.5,lineHeight:21}},
      metricColor:{ndvi:'#2ec497',precip:'#49b0d6',temp:'#eb8a5b',eei:'#2ec497',risk:'#ab98e0',water:'#49b0d6',carbon:'#82c454'},
      riskPalette:{'高':'#eb7363','中':'#e8b349','低':'#2ec497','无法评估':'#7b8b94'} as Record<string,string>,
      accent:'#2ec497',blue:'#49b0d6',gold:'#e8b349',negative:'#eb7363',violet:'#ab98e0'
    }
  }
  return {
    chartInk,axisInk,gridLine:'rgba(20,32,36,0.08)',borderColor:'rgba(20,32,36,0.15)',cursorInk,
    surfaceBg:'#ffffff',softBg:'#f6f8f7',radarArea:['#ffffff','#f6f8f7'],
    tooltipStyle:{...tooltipStyle,padding:[10,14],extraCssText:'border-radius:10px;box-shadow:0 8px 24px rgba(16,26,30,0.09);',textStyle:{color:chartInk,fontSize:13.5,lineHeight:21}},
    metricColor,
    riskPalette:{'高':'#c94426','中':'#b86a14','低':'#146c56','无法评估':'#617178'} as Record<string,string>,
    accent:'#146c56',blue:'#216ca8',gold:'#b86a14',negative:'#c94426',violet:'#6e52a8'
  }
}

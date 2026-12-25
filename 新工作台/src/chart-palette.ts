import { getTheme, type ThemeMode } from './theme.ts'

// Canvas and ECharts don't resolve CSS custom properties. Use the same dark observatory scales in every scene.
export const chartInk='#eef2f4',axisInk='#8b9ba4',gridLine='rgba(232,240,244,0.075)',cursorInk='#e8b349'
export const changeColors=['#c94426','#e0783c','#e8b078','#d7dedb','#6bc2b0','#28947e','#186a58']
export const metricColor={
  ndvi:'#2ec497',precip:'#49b0d6',temp:'#eb8a5b',eei:'#2ec497',risk:'#ab98e0',water:'#49b0d6',carbon:'#82c454'
}
export const tooltipStyle={
  backgroundColor:'rgba(11,16,22,0.94)',borderColor:'rgba(232,240,244,0.16)',textStyle:{color:chartInk,fontSize:14,lineHeight:22}
}

export function getChartPalette(_theme:ThemeMode=getTheme()){
  const border='rgba(232,240,244,0.16)'
  return {
    chartInk,axisInk,gridLine,borderColor:border,cursorInk,
    surfaceBg:'#11161c',softBg:'#161d24',radarArea:['rgba(20,27,34,0.7)','rgba(14,19,25,0.4)'],
    tooltipStyle:{backgroundColor:'rgba(11,16,22,0.94)',borderColor:border,padding:[10,14],extraCssText:'border-radius:10px;backdrop-filter:blur(12px);box-shadow:0 12px 32px rgba(0,0,0,0.48);',textStyle:{color:chartInk,fontSize:13.5,lineHeight:21}},
    metricColor,
    riskPalette:{'高':'#eb7363','中':'#e8b349','低':'#2ec497','无法评估':'#7b8b94'} as Record<string,string>,
    accent:'#2ec497',blue:'#49b0d6',gold:'#e8b349',negative:'#eb7363',violet:'#ab98e0'
  }
}

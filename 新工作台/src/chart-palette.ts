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
    const ink='#ecf4f2',axis='#8ea5a1',grid='rgba(214,232,228,0.11)',border='rgba(214,232,228,0.22)',cursor='#f2b646'
    return {
      chartInk:ink,axisInk:axis,gridLine:grid,borderColor:border,cursorInk:cursor,
      surfaceBg:'#131c22',softBg:'#18232a',radarArea:['#131c22','#18232a'],
      tooltipStyle:{backgroundColor:'#18232a',borderColor:border,textStyle:{color:ink,fontSize:14,lineHeight:22}},
      metricColor:{ndvi:'#32c79a',precip:'#46b2d8',temp:'#f28b5b',eei:'#34d399',risk:'#b09ce8',water:'#38bdf8',carbon:'#86c952'},
      riskPalette:{'高':'#f27461','中':'#f2b646','低':'#32c79a','无法评估':'#7f9794'} as Record<string,string>,
      accent:'#32c79a',blue:'#46b2d8',gold:'#f2b646',negative:'#f27461',violet:'#b09ce8'
    }
  }
  return {
    chartInk,axisInk,gridLine,borderColor:'#ccd4ce',cursorInk,
    surfaceBg:'#ffffff',softBg:'#f5f6f4',radarArea:['#ffffff','#f5f6f4'],
    tooltipStyle,
    metricColor,
    riskPalette:{'高':'#c94426','中':'#b86a14','低':'#186a58','无法评估':'#7a898e'} as Record<string,string>,
    accent:'#186a58',blue:'#216ca8',gold:'#b86a14',negative:'#c94426',violet:'#6e52a8'
  }
}

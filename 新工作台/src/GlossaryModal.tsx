import {useEffect} from 'react'
import {X} from 'lucide-react'

const TERMS: [string, string][] = [
  ['植被绿度（NDVI）', '通过卫星遥感监测地表植物叶绿度与覆盖茂密程度的常用指标，读数越高表示植被越茂密、长势越好；差值为正表示变绿升高，为负表示变暗降低。'],
  ['较上年 / 当年值 / 对比基年 / 双年对比', '历年变化地图提供的 4 种阅读方式：「较上年」看相邻两年的增减；「当年值」看所选年份的原始读数；「对比基年」看相对某固定年份（如 2015 年）的累计变化；「双年对比」左右同屏联动对比两个年份。'],
  ['RSEI 遥感生态指数', '综合绿度、湿度、热度与干度四项遥感分量得到的区域综合生态指数，用于辅助核查子流域整体生态环境状态，与单站 NDVI 尺度不同。'],
  ['林格（约 463 m 森林小格）', '基于 MODIS MOD13Q1 像元划定的固定森林样方（每格约 463 m × 463 m，含 4 个更细子格），用于逐期追踪偏干前后的植被绿度变化。站点缓冲区 ≠ 森林小格，两者结论不可互推。'],
  ['所属 5 km 降水网格', 'CHIRPS v2 逐月降水数据集的空间网格单元（空间分辨率约 0.05° ≈ 5 km）。同一降水网格内的多个森林小格共享同一降水序列，统计时不作为独立降水样本累加。'],
  ['持续下降批', '在研究偏干时段内，NDVI 同季偏差连续两期 ≤ −0.03 的森林小格集合。石鼓南侧主试验中 173 格中 165 格可判（8 格因事件期缺测排除），其中 9 格进入持续下降批。'],
  ['首达线（回升线）', '随访期内 NDVI 同季偏差连续两期达到 ≥ −0.02 的判定阈值。仅说明绿度观测首次回到参考区间附近，不代表生态功能已完全恢复，后续期次仍可能再次低于该线。'],
  ['EEI 生态筛查指数', '本项目使用的经验筛查分值（jinsha-legacy-ecology-v1，未封顶，无固定 100 分上限），地形与覆盖背景固定，跨年变化主要由年降水驱动；未经过独立地面样地校准。'],
  ['综合生态风险敏感性', '基于气温、降水与背景脆弱度的相对压力代理指数（≥58 高、45–58 中、<45 低），与 EEI 维度不同、不构成因果关系，也不能解释为灾害发生概率。'],
  ['复核项数', '站级输入与变化自动核查规则触发的提示条数（单位：项），覆盖月年不符、档案与台账温差/雨差、绿度或 EEI 突变等；提示仅用于确定复核优先级，不直接判定数据错误。'],
]

export function GlossaryModal({open, onClose}: {open: boolean; onClose: () => void}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return <div className="help-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <section className="help-dialog glossary-dialog" role="dialog" aria-modal="true" aria-labelledby="glossary-title">
      <button type="button" className="guide-close" aria-label="关闭术语表" onClick={onClose}><X size={20}/></button>
      <span className="eyebrow">口径与术语说明</span>
      <h2 id="glossary-title">核心术语与统计口径表</h2>
      <p>以下解释覆盖界面首次出现的专业概念及研究尺度边界。</p>
      <dl className="glossary-list">
        {TERMS.map(([term, desc]) => <div key={term}><dt>{term}</dt><dd>{desc}</dd></div>)}
      </dl>
      <button type="button" className="help-skip" onClick={onClose}>关闭术语表</button>
    </section>
  </div>
}

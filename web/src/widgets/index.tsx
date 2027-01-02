import type { ComponentType } from 'react'
import { WIDGETS, type Type } from '../../../shared/widgets.ts'
import { AiWidget } from './ai.tsx'
import { Frame, Nothing, type WidgetProps } from './frame.tsx'
import { BudgetWidget, CostsWidget, EarnsWidget, FlowWidget, LateWidget, MoneyWidget, MonthsWidget, PaymentsWidget, PricesWidget, ProfitWidget, SaveWidget, TotalWidget, YearWidget } from './money.tsx'
import { ActivityWidget, AheadWidget, AlertsWidget, CalendarWidget, ChangedWidget, ChecklistWidget, EndsWidget, ErrorsWidget, InventoryWidget, LanesWidget, LatestWidget, MapWidget, NoteWidget, OldWidget, ProjectsWidget, ProjectWidget, TasksWidget, ToolsWidget, VisitorsWidget, WallWidget } from './work.tsx'

const VIEW: Record<Type, ComponentType<WidgetProps>> = {
  money: MoneyWidget, total: TotalWidget, costs: CostsWidget, budget: BudgetWidget, payments: PaymentsWidget, year: YearWidget, ai: AiWidget, prices: PricesWidget, save: SaveWidget, flow: FlowWidget,
  profit: ProfitWidget, earns: EarnsWidget, months: MonthsWidget, late: LateWidget,
  inventory: InventoryWidget, projects: ProjectsWidget, project: ProjectWidget, tasks: TasksWidget, checklist: ChecklistWidget, map: MapWidget,
  lanes: LanesWidget, wall: WallWidget, latest: LatestWidget, errors: ErrorsWidget, visitors: VisitorsWidget,
  alerts: AlertsWidget, ends: EndsWidget, old: OldWidget, tools: ToolsWidget,
  changed: ChangedWidget, activity: ActivityWidget, calendar: CalendarWidget, ahead: AheadWidget, note: NoteWidget,
}

/** One widget, whatever it is. An app that was deleted leaves one that asks for another. */
export function WidgetView(p: WidgetProps) {
  const { w, d } = p
  const { name, app } = WIDGETS[w.type]
  if (app && (w.app || app === 'must') && !d.apps.some((a) => a.id === w.app)) return <Frame d={d} w={w} title={name}><Nothing button="Choose an app" to={p.setUp}>{w.app ? 'The app this was about is gone.' : 'This is about one app.'}</Nothing></Frame>
  const View = VIEW[w.type]
  return <View {...p} />
}

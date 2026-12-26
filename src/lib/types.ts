// 数据库行类型（与 script/0001_init.sql 对应）

export interface Category {
  id: string
  owner: string
  name: string
  parent: string | null
  /** 嘉立创 catalogId（小类导入时写入，用于与商城数据关联） */
  lcsc_id: number | null
  location_prefix: string | null
  /** 参数模板（列表查询不返回，编辑时按需加载） */
  params?: unknown
  threshold: number
  /** 同父级下排序序号（升序） */
  sort_order: number
  created_at: string
}

/** 分类参数模板项 */
export interface CategoryParam {
  key: string
  name: string
  values: string[]
}

/** 供应商（扁平列表，无分组） */
export interface SupplierRow {
  id: string
  owner: string
  name: string
  addr: string | null
  contact: string | null
  phone: string | null
  note: string | null
  created_at: string
}

export interface MaterialRow {
  id: string
  owner: string
  category_id: string | null
  name: string
  model: string | null
  brand: string | null
  package: string | null
  part_no: string | null
  threshold: number
  params: Record<string, unknown>
  /**
   * 累计入库数量（单调递增）。与 use_qty 分离，出入库只需对单列做原子增量
   * （update ... set total_qty = total_qty + ?），避免「读-改-写」导致的并发覆盖。
   */
  total_qty: number
  /** 累计出库数量（单调递增） */
  use_qty: number
  /**
   * 当前可用库存 = total_qty - use_qty。
   * 【派生值】不是数据库列，由 store 在返回行时计算，供上层展示/校验使用；
   * 写入时请勿直接改它，应走出入库单或直接改 total_qty / use_qty。
   */
  qty: number
  location: string | null
  price: number
  image_path: string | null
  datasheet_path: string | null
  link: string | null
  remark: string | null
  alternates: string[]
  created_at: string
  categories?: { name: string | null; threshold: number | null; parent_name?: string | null } | null
}

/**
 * 待创建物料（暂存，未落库）。
 * BOM / 库存导入场景下，从立创或手工新增的物料先在内存中绑定到行，
 * 用户点「保存」时才统一 createMaterial → 入库 → 写附件 → 建采购单。
 */
export interface MaterialDraft {
  name: string
  model: string | null
  brand: string | null
  package: string | null
  part_no: string | null
  category_id: string | null
  params: Record<string, unknown>
  /** 初始库存 > 0 时，落库后走 stockInOrder 自动生成「初始入库」单（产生流水） */
  qty: number
  location: string | null
  price: number
  threshold: number
  image_path: string | null
  datasheet_path: string | null
  link: string | null
  /** 备注说明（如导入来源文件名） */
  remark: string | null
  /** 立创附件（数据手册 / 认证资料 / 行业资讯），落库后写入 material_files */
  files?: { name: string; url: string; file_type: string }[]
}

/** 新增物料表单的保存结果 */
export interface MaterialFormResult {
  /** 表单产出的物料数据 */
  draft: MaterialDraft
  /** 已落库的物料行；暂存模式（deferPersist）下为 null */
  material: MaterialRow | null
}

export interface StockLog {
  id: string
  owner: string
  material_id: string | null
  type: 'in' | 'out'
  qty: number
  /** 入库时记录的供应商 */
  supplier_id: string | null
  note: string | null
  created_at: string
  /** 记录状态：normal = 有效 | void = 已撤销（老数据为 null，按有效处理） */
  status?: 'normal' | 'void' | null
  /** 撤销原因 */
  void_reason?: string | null
  /** 撤销时间 */
  voided_at?: string | null
  /** 所属出入库单（legacy 旧数据可能为空） */
  order_id?: string | null
  /** 所属单号（冗余展示用，联表带出） */
  order_no?: string | null
  materials?: { name: string | null; model: string | null; package: string | null; brand?: string | null; categories?: { name: string | null } | null } | null
  suppliers?: { name: string | null } | null
}

/** 出入库单来源 */
export type StockOrderSource =
  | 'manual'    // 手工出入库（卡片 ⇄ / 库存页）
  | 'init'      // 新建物料初始库存
  | 'import'    // 订单导入入库
  | 'bom'       // BOM 领料出库
  | 'purchase'  // 待采单完成采购入库
  | 'stocktake' // 盘点差异调整（盘盈 in / 盘亏 out）
  | 'scan_lcsc' // 立创扫码入库（移动端扫码入库(立创)）
  | 'legacy'    // 历史流水迁移归并的旧单

/** 出入库单：先有单，再有明细（stock_log.order_id 挂单） */
export interface StockOrder {
  id: string
  owner: string
  /** 单号：RK20261019-0001（入库）/ CK20261019-0002（出库），按类型+日期递增；legacy 单按流水原始日期编号 */
  order_no: string | null
  type: 'in' | 'out'
  source: StockOrderSource
  /** 关联业务单 id：BOM 领料记录 / 待采单 / 盘点单 */
  source_id: string | null
  /** 摘要标题：如「订单导入：xxx.xls」「BOM 领料：项目A（2 套）」 */
  title: string | null
  /** 供应商（入库单记单级） */
  supplier_id: string | null
  note: string | null
  /** 明细条数（冗余，列表免 count） */
  item_count: number
  /** 数量合计（冗余） */
  total_qty: number
  /** normal = 有效 | void = 已整单撤销（明细全部 void） */
  status: 'normal' | 'void'
  void_reason: string | null
  voided_at: string | null
  created_at: string
  /** 列表联查：供应商名称 */
  suppliers?: { name: string | null } | null
}

// ===== 库存盘点 =====
export interface StockTake {
  id: string
  owner: string
  name: string
  note: string | null
  status: string
  created_at: string
  /** 汇总（列表展示用） */
  item_count?: number | null
  diff_count?: number | null
}

export interface StockTakeItem {
  id: string
  take_id: string
  material_id: string | null
  material_name: string | null
  /** 账面数量 */
  book_qty: number
  /** 实盘数量 */
  actual_qty: number
  /** 差异 = 实盘 - 账面 */
  diff: number
  created_at: string
}

// ===== 呆滞料 =====
export interface StagnantRow {
  id: string
  name: string
  model: string | null
  brand: string | null
  package: string | null
  part_no: string | null
  qty: number
  price: number
  /** 最近一次出入库时间（无流水则取入库时间）；null 表示未知 */
  last_move: string | null
  /** 距今天数（无记录视为极大值） */
  days: number
}

export interface BomProject {
  id: string
  owner: string
  name: string
  created_at: string
}

export interface BomItem {
  id: string
  project_id: string
  material_id: string | null
  raw: string | null
  qty: number
  matched: boolean
  materials?: MaterialRow | null
}

/** 领料记录：一次领料出库（可多套）生成一条，便于按 BOM 维度追溯历史 */
export interface BomPickRecord {
  id: string
  project_id: string
  /** 本次领料的套数（每套按 BOM 各行 qty 出库） */
  sets: number
  note: string | null
  created_at: string
}

/**
 * 物料附件（数据手册 / 认证资料 / 行业资讯），一个物料可有多个。
 * file_type 沿用立创分类：pdf_property 数据手册 / certification_data_property 认证资料 / industry_information 行业资讯
 */
export interface MaterialFile {
  id: string
  owner: string
  material_id: string
  name: string
  url: string
  file_type: string | null
  /** lcsc = 立创导入，manual = 手工添加 */
  source: string | null
  sort_order: number
  created_at: string
}

/** 待采购单（主表）：来源可以是 BOM 导入的缺料行，也可以手工新建 */
export interface PurchaseOrder {
  id: string
  owner: string
  name: string
  /** 来源：bom = BOM 导入生成，manual = 手工新建 */
  source: string | null
  /** 关联的 BOM 项目 id（来源为 bom 时） */
  source_id: string | null
  note: string | null
  /** 状态：pending = 采购中（可编辑 / 可删除 / 可完成采购），done = 已完成（只读、不可删） */
  status: string | null
  created_at: string
}

/** 待采购明细：未匹配物料没有 material_id，靠名称/型号等快照字段描述 */
export interface PurchaseItem {
  id: string
  order_id: string
  material_id: string | null
  name: string
  model: string | null
  brand: string | null
  package: string | null
  part_no: string | null
  /** 需求数量 */
  qty: number
  /** 建单时的库存快照 */
  stock_qty: number | null
  /** 缺料数量 = max(0, 需求 - 库存) */
  lack_qty: number
  /** 备注（位号 / 来源行） */
  note: string | null
  /** 是否已处理（已入库或已忽略） */
  done: boolean
  created_at: string
  materials?: { name: string | null; model: string | null; package: string | null; qty: number | null } | null
}

/** 基础数据字典类型（如 库位、出库用途） */
export interface DictType {
  id: string
  owner: string
  /** 字典标识（如 location / out_purpose），同 owner 下唯一 */
  key: string
  /** 显示名（如 库位） */
  name: string
  /** 内置字典（库位/出库用途）不可删除 */
  builtin: boolean
  sort_order: number
  created_at: string
}

/** 字典项 */
export interface DictItem {
  id: string
  owner: string
  dict_key: string
  label: string
  sort_order: number
  created_at: string
}

// ===== 标签打印模板 =====

/** 标签内的一个内容块：位置尺寸以「单元块」为单位（栅格 rows × cols） */
export interface LabelBlock {
  id: string
  /** field = 取物料字段值；text = 固定文本 */
  type: 'field' | 'text'
  /** 左上角所在单元块坐标（从 0 开始） */
  x: number
  y: number
  /** 占几个单元块（跨行 / 跨列即合并） */
  w: number
  h: number
  /**
   * 取值来源。固定字段用主表列名（name / model / brand / package / part_no /
   * location / category_minor / qty / price / id）；分类参数用 `param:<key>`。
   */
  field?: string
  /** 值前缀，如「型号：」 */
  prefix?: string
  /** type=text 时的固定文本 */
  text?: string
  align?: 'left' | 'center' | 'right'
  valign?: 'top' | 'middle' | 'bottom'
  /** 覆盖模板默认字号 */
  font_pt?: number
  bold?: boolean
  /** 内容过长时自动缩小字号塞进格子 */
  auto_shrink?: boolean
  /** 取值为空时：keep 保留空格子 / hide 连块一起不画 */
  empty_behavior?: 'keep' | 'hide'
}

/** 纸张与贴纸排版（沿用贴纸打印工具的参数，用于抵消实际打印偏移） */
export interface LabelSheetLayout {
  paper: 'A4' | 'A5' | 'LETTER' | 'CUSTOM'
  paper_w: number
  paper_h: number
  /** 整张不干胶尺寸 */
  sheet_w: number
  sheet_h: number
  /** 一张纸上排几个标签 */
  cols: number
  rows: number
  /** 贴纸四周留白与标签间距（mm） */
  pad: number
  gap_w: number
  gap_h: number
  pos_mode: 'center' | 'custom'
  off_x: number
  off_y: number
  /** 比例校正 = 100 ÷ 实测基准条长度 */
  scale_fix: number
  /** 打印辅助线（裁切用） */
  guides: boolean
  /** 辅助线打满整页：标签没有物料（空格子）时也打印辅助线；false 时只画有物料的标签 */
  guides_full_page?: boolean
  /** 自动铺满整页：自动算 列×行、居中、偏移 0/0，与手动排版互斥 */
  auto_fill?: boolean
}

/** 某个分类在模板里的标签配置：尺寸共用模板，字段各分类不同 */
export interface LabelCatConfig {
  category_id: string
  /** 该分类显示的字段块（在模板固定尺寸内排版） */
  blocks: LabelBlock[]
  /** 该分类内排序：cat = 分类序号，field = 指定扩展字段 */
  sort_mode: 'cat' | 'field'
  /** sort_mode=field 时使用的扩展字段 key（本分类参数） */
  sort_field: string | null
  /** 排序方向 */
  sort_dir: 'asc' | 'desc'
}

/** 标签打印模板：一套模板 = 一种标签尺寸 + 每个分类各自的字段布局 */
export interface LabelTemplate {
  id: string
  owner: string
  name: string
  /** 单个标签尺寸（mm）；全模板共用，分类配置不覆盖 */
  width_mm: number
  height_mm: number
  /** 标签内部栅格：grid_rows × grid_cols 个单元块，块的 x/y/w/h 以此为刻度（对应库表 label_templates.grid_rows / grid_cols） */
  grid_rows: number
  grid_cols: number
  /** 分类配置列表：每个分类一份自己的 blocks 与排序 */
  cats: LabelCatConfig[]
  default_font_pt: number
  /** 纸张 / 排版参数 */
  layout: LabelSheetLayout
  /** 默认模板（唯一），无命中时的兜底 */
  is_default: boolean
  /** 内置模板：由脚本种子写入，App 层禁止删除 */
  builtin?: boolean
  created_at: string
  deleted_at: string | null
}

/**
 * 随心标签的纸张 / 排版参数。
 * 与 LabelSheetLayout 的区别：没有独立的「贴纸」层，标签直接排整张纸上；
 * 每页 列×行 由纸张与标签尺寸自动算出。
 */
export interface FreeLabelLayout {
  paper: 'A4' | 'A5' | 'LETTER' | 'CUSTOM'
  paper_w: number
  paper_h: number
  /** 单个标签尺寸（mm） */
  label_w: number
  label_h: number
  /** 每页排几个标签（自动算，不手工填） */
  cols: number
  rows: number
  /** 四周留白与标签间距（mm） */
  pad: number
  gap_w: number
  gap_h: number
  /** 相对居中位置的偏移（mm），用于抵消打印机走纸偏差 */
  off_x: number
  off_y: number
  /** 比例校正 = 100 ÷ 实测基准条长度 */
  scale_fix: number
  /** 打印辅助线（裁切用） */
  guides: boolean
  /** 标签文字字号（pt） */
  font_pt: number
  /** 每页格数变化时：keep = 内容重排（可自动增页）；trim = 保持页数（丢弃超出内容） */
  reflow: 'keep' | 'trim'
  /** 空格子的序号提示 */
  ph_mode: 'hover' | 'always' | 'none'
  /** 打印时在最前面加印一张校准页 */
  calib: boolean
  /** 屏幕预览缩放（不参与打印） */
  zoom: number
}

/** 随心标签的全部状态：每页每格的文本 + 排版参数 */
export interface FreeLabelState {
  /** 每页的格子文本，长度 = cols × rows */
  pages: string[][]
  layout: FreeLabelLayout
}

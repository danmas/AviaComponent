import React from 'react';
import isoBenchLvl1Img from '../assets/images/iso_bench_lvl1_1796713154536.jpg';
import isoBenchLvl2Img from '../assets/images/iso_bench_lvl2_1796723053727.jpg';
import isoBenchLvl4Img from '../assets/images/iso_bench_lvl4_1796723054841.jpg';
import isoBenchLvl5Img from '../assets/images/iso_bench_lvl5_1796713154871.jpg';
import isoBenchImg from '../assets/images/iso_bench_fitter_1796660379722.jpg';
import isoCncImg from '../assets/images/iso_cnc_lathe_1796660381905.jpg';
import isoDirectorOfficeImg from '../assets/images/iso_director_office_1796660687342.jpg';
import isoOfficeLvl1Img from '../assets/images/iso_office_lvl1_1796723726078.jpg';
import isoOfficeLvl2Img from '../assets/images/iso_office_lvl2_1796723726251.jpg';
import isoOfficeLvl4Img from '../assets/images/iso_office_lvl4_1796723729822.jpg';
import isoOfficeLvl5Img from '../assets/images/iso_office_lvl5_1796723734181.jpg';
import isoFurnaceLvl1Img from '../assets/images/iso_furnace_lvl1_1796669803215.jpg';
import isoFurnaceLvl2Img from '../assets/images/iso_furnace_lvl2_1796669797251.jpg';
import isoFurnaceLvl4Img from '../assets/images/iso_furnace_lvl4_1796710288884.jpg';
import isoFurnaceLvl5Img from '../assets/images/iso_furnace_lvl5_1796710296866.jpg';
import isoFurnaceImg from '../assets/images/iso_heat_furnace_1796660382589.jpg';
import isoLatheLvl1Img from '../assets/images/iso_lathe_lvl1_1796669796670.jpg';
import isoLatheLvl2Img from '../assets/images/iso_lathe_lvl2_1796669786710.jpg';
import isoLatheLvl4Img from '../assets/images/iso_lathe_lvl4_1796710284325.jpg';
import isoLatheLvl5Img from '../assets/images/iso_lathe_lvl5_1796710286525.jpg';
import isoMillLvl1Img from '../assets/images/iso_mill_lvl1_1796669788805.jpg';
import isoMillLvl2Img from '../assets/images/iso_mill_lvl2_1796669799828.jpg';
import isoMillLvl4Img from '../assets/images/iso_mill_lvl4_1796710287823.jpg';
import isoMillLvl5Img from '../assets/images/iso_mill_lvl5_1796710288970.jpg';
import isoMillImg from '../assets/images/iso_mill_machine_1796660382029.jpg';
import isoQcLvl1Img from '../assets/images/iso_qc_lvl1_1796713158782.jpg';
import isoQcLvl2Img from '../assets/images/iso_qc_lvl2_1796723055591.jpg';
import isoQcLvl4Img from '../assets/images/iso_qc_lvl4_1796723057817.jpg';
import isoQcLvl5Img from '../assets/images/iso_qc_lvl5_1796713159742.jpg';
import isoQcImg from '../assets/images/iso_qc_inspector_1796660381879.jpg';
import isoQcDeskImg from '../assets/images/iso_qc_lvl3_desk_new.jpg';
import isoFinalLvl1Img from '../assets/images/iso_final_lvl1_new.jpg';
import isoFinalLvl2Img from '../assets/images/iso_final_lvl2_new.jpg';
import isoFinalLvl3Img from '../assets/images/iso_final_lvl3_new.jpg';
import isoFinalLvl4Img from '../assets/images/iso_final_lvl4_new.jpg';
import isoFinalLvl5Img from '../assets/images/iso_final_lvl5_new.jpg';
import isoTestLvl1Img from '../assets/images/iso_test_lvl1_new.jpg';
import isoTestLvl2Img from '../assets/images/iso_test_lvl2_new.jpg';
import isoTestLvl3Img from '../assets/images/iso_test_lvl3_new.jpg';
import isoTestLvl4Img from '../assets/images/iso_test_lvl4_new.jpg';
import isoTestLvl5Img from '../assets/images/iso_test_lvl5_new.jpg';
import isoWarehouseLvl1Img from '../assets/images/iso_warehouse_lvl1_1796713160814.jpg';
import isoWarehouseLvl2Img from '../assets/images/iso_warehouse_lvl2_1796723057847.jpg';
import isoWarehouseLvl4Img from '../assets/images/iso_warehouse_lvl4_1796723061330.jpg';
import isoWarehouseLvl5Img from '../assets/images/iso_warehouse_lvl5_1796713159784.jpg';
import isoWarehouseImg from '../assets/images/iso_warehouse_fg_1796660396018.jpg';
import type { AreaSnapshot } from '../engine/replayEngine';
import type { OfficeState } from '../types/sim';

export type MachineTier = 1 | 2 | 3 | 4 | 5;
export type MachineLineId = 'lathe' | 'mill' | 'furnace' | 'bench' | 'test' | 'qc' | 'warehouse' | 'office';

export const ALL_MACHINE_TIERS: MachineTier[] = [1, 2, 3, 4, 5];

export interface MachineTierPreviewMap {
  lathe: MachineTier;
  mill: MachineTier;
  furnace: MachineTier;
  bench: MachineTier;
  /** Испытательный стенд: свой набор картинок, отдельно от окончательного контроля. */
  test: MachineTier;
  qc: MachineTier;
  warehouse: MachineTier;
  office: MachineTier;
}

export const DEFAULT_MACHINE_TIERS: MachineTierPreviewMap = {
  lathe: 3,
  mill: 3,
  furnace: 3,
  bench: 3,
  test: 3,
  qc: 3,
  warehouse: 3,
  office: 3,
};

export interface MachineTierAsset {
  lineId: MachineLineId;
  tier: MachineTier;
  name: string;
  tierLabel: string;
  eraLabel: string;
  description: string;
  humorNote: string;
  image: string;
  fileName: string;
}

export interface MachineTierLine {
  lineId: MachineLineId;
  category: 'production' | 'support';
  areaId: string;
  title: string;
  subtitle: string;
  tiers: MachineTierAsset[];
}

export const MACHINE_TIER_CATALOG: MachineTierLine[] = [
  {
    lineId: 'lathe',
    category: 'production',
    areaId: 'area-cnc-turn',
    title: 'Токарный участок',
    subtitle: 'Эволюция от ременного ручного станка до квантово-лазерной левитации',
    tiers: [
      {
        lineId: 'lathe',
        tier: 1,
        name: 'Токарный «Мастер-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Ременной ручной привод',
        description:
          'Чугунный трудяга на деревянном верстаке, маховички вручную, маслёнка всегда под рукой.',
        humorNote: 'Токарь крутит штурвал с душой и иногда разговаривает с ремнём.',
        image: isoLatheLvl1Img,
        fileName: 'iso_lathe_lvl1_1796669796670.jpg',
      },
      {
        lineId: 'lathe',
        tier: 2,
        name: 'Полуавтомат «Токарь-2М»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Защитный кожух и УЦИ',
        description:
          'Крепкий цеховой станок с экраном координат, оранжевым кожухом патрона и поддоном стружки.',
        humorNote: 'Уже не брызгает маслом в директора, а стружка завивается кудряшками.',
        image: isoLatheLvl2Img,
        fileName: 'iso_lathe_lvl2_1796669786710.jpg',
      },
      {
        lineId: 'lathe',
        tier: 3,
        name: 'ЧПУ Центр «Токарь-Про»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Закрытый высокоскоростной ЧПУ',
        description:
          'Современный высокопроизводительный токарный центр с автоматическим циклом и герметичной кабиной.',
        humorNote: 'Стружка летит веером, а оператор только важно поправляет очки.',
        image: isoCncImg,
        fileName: 'iso_cnc_lathe_1796660381905.jpg',
      },
      {
        lineId: 'lathe',
        tier: 4,
        name: 'Робоячейка «КиберТокарь-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Автоподача + роборука',
        description:
          'Белоснежный роботизированный комплекс с панорамным стеклом, автоподатчиком прутков и шустрой оранжевой роборукой.',
        humorNote: 'Обеденный перерыв отменён — роборука не пьёт чай и не курит у ворот.',
        image: isoLatheLvl4Img,
        fileName: 'iso_lathe_lvl4_1796710284325.jpg',
      },
      {
        lineId: 'lathe',
        tier: 5,
        name: 'Лазер-токарка «Люмен-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Магнитная левитация и лазеры',
        description:
          'Вал парит в магнитном поле, а перекрёстные лучи точат его без единой стружки под присмотром голограммы и дрончика.',
        humorNote: 'Стружки нет вообще — уборщица ушла в отпуск на полгода.',
        image: isoLatheLvl5Img,
        fileName: 'iso_lathe_lvl5_1796710286525.jpg',
      },
    ],
  },
  {
    lineId: 'mill',
    category: 'production',
    areaId: 'area-mill',
    title: 'Фрезерный участок',
    subtitle: 'От классической вертикальной фрезы со штурвалами до голографического фаб-купола',
    tiers: [
      {
        lineId: 'mill',
        tier: 1,
        name: 'Фрезер «Кустарь-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Ручная подача по 3 осям',
        description:
          'Компактный чугунный вертикальный фрезер, тиски, коробочка фрез и деревянная щётка-смётка.',
        humorNote: 'Главный датчик точности — прищур мастера и кисточка для стружки.',
        image: isoMillLvl1Img,
        fileName: 'iso_mill_lvl1_1796669788805.jpg',
      },
      {
        lineId: 'mill',
        tier: 2,
        name: 'Фрезер «Контур-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Экран УЦИ и подача СОЖ',
        description:
          'Уверенный промышленный фрезер с прозрачным защитным экраном, гибкой лампой и трубкой СОЖ.',
        humorNote: 'Ловит микроны и аккуратно складывает шестерёнки на деревянный поднос.',
        image: isoMillLvl2Img,
        fileName: 'iso_mill_lvl2_1796669799828.jpg',
      },
      {
        lineId: 'mill',
        tier: 3,
        name: 'ЧПУ Фрезер «Профи-3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Многоосевой обрабатывающий центр',
        description:
          'Высококлассный фрезерный комплекс с быстрой сменой инструмента и точнейшим позиционированием.',
        humorNote: 'Вырезает пазы так ровно, что ОТК аж грустит — придраться не к чему.',
        image: isoMillImg,
        fileName: 'iso_mill_machine_1796660382029.jpg',
      },
      {
        lineId: 'mill',
        tier: 4,
        name: '5-осевой «АвтоФреза-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Палетный сменщик + робот',
        description:
          'Ультрасовременный 5-осевой центр с подъёмным стеклянным колпаком, сменными столами и белым роботом-манипулятором.',
        humorNote: 'Точит корпуса с пяти сторон сразу — даже щёточка рядом скучает без дела.',
        image: isoMillLvl4Img,
        fileName: 'iso_mill_lvl4_1796710287823.jpg',
      },
      {
        lineId: 'mill',
        tier: 5,
        name: 'Фаб-купол «Сфера-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: '4-лучевой голографический синтез',
        description:
          'Геодезический купол с четырьмя энергетическими манипуляторами и парящим голокубом чертежа в реальном времени.',
        humorNote: 'Инженер просто любуется голограммой — деталь сама принимает нужную форму.',
        image: isoMillLvl5Img,
        fileName: 'iso_mill_lvl5_1796710288970.jpg',
      },
    ],
  },
  {
    lineId: 'furnace',
    category: 'production',
    areaId: 'area-heat',
    title: 'Термообработка (Печь)',
    subtitle: 'От уютного кирпичного горна до карманного плазменного мини-солнца',
    tiers: [
      {
        lineId: 'furnace',
        tier: 1,
        name: 'Горн «Уголёк-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Кирпичный очаг и муфель',
        description:
          'Небольшой кирпичный горн с железной трубой, мини-муфельной печкой на столике, щипцами и наковальней.',
        humorNote: 'Калит сталь душевно, а заодно идеально сушит варежки зимой.',
        image: isoFurnaceLvl1Img,
        fileName: 'iso_furnace_lvl1_1796669803215.jpg',
      },
      {
        lineId: 'furnace',
        tier: 2,
        name: 'Электропечь «Жар-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Камерная печь с тележкой',
        description:
          'Клёпаная стальная электропечь с латунным термометром, пультом и откатной тележкой под горячие валы.',
        humorNote: 'Термист катает светящиеся заготовки, как шеф-повар горячие багеты.',
        image: isoFurnaceLvl2Img,
        fileName: 'iso_furnace_lvl2_1796669797251.jpg',
      },
      {
        lineId: 'furnace',
        tier: 3,
        name: 'Печь «Термо-Макс 3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Промышленная садка до 8 шт.',
        description:
          'Мощная промышленная печь термообработки для полной садки с равномерным прогревом на 1440 минут.',
        humorNote: 'Настоящая сауна для стали — вмещает целую партию за один заход.',
        image: isoFurnaceImg,
        fileName: 'iso_heat_furnace_1796660382589.jpg',
      },
      {
        lineId: 'furnace',
        tier: 4,
        name: 'Индукция «Индуктрон-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Вакуумная индукция + шаттл',
        description:
          'Титановая вакуумная цилиндр-печь с медными индукционными витками, рельсовым шаттлом и роботизированной загрузкой.',
        humorNote: 'Греет металл изнутри без дыма — датчики пожарной сигнализации наконец выдохнули.',
        image: isoFurnaceLvl4Img,
        fileName: 'iso_furnace_lvl4_1796710288884.jpg',
      },
      {
        lineId: 'furnace',
        tier: 5,
        name: 'Плазма-ядро «Гелиос-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Магнитное плазменное мини-солнце',
        description:
          'Золотые кольца магнитного удержания с миниатюрной звездой внутри — заготовки закаливаются прямо на орбите ядра.',
        humorNote: 'Загорать рядом с печкой запрещено техникой безопасности (но очень хочется).',
        image: isoFurnaceLvl5Img,
        fileName: 'iso_furnace_lvl5_1796710296866.jpg',
      },
    ],
  },
  {
    lineId: 'bench',
    category: 'support',
    areaId: 'area-bench',
    title: 'Слесарный участок',
    subtitle: 'От старого деревянного верстака с тисками до парных роборучек-полировщиков',
    tiers: [
      {
        lineId: 'bench',
        tier: 1,
        name: 'Верстак «Напильник-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Тиски, ножовка и табуретка',
        description:
          'Уютный деревянный верстак с чугунными тисками, доской напильников, латунным штангенциркулем и лампой на прищепке.',
        humorNote: 'Главное правило слесаря: если деталь не лезет — доработать напильником.',
        image: isoBenchLvl1Img,
        fileName: 'iso_bench_lvl1_1796713154536.jpg',
      },
      {
        lineId: 'bench',
        tier: 2,
        name: 'Верстак «Точило-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Металлический стол, точило и тумба',
        description:
          'Стальной верстак с красными тисками, двухдисковым точилом, инструментальной тумбой на колёсиках и стендом ключей.',
        humorNote: 'Искры летят красиво, а любимый гаечный ключ наконец-то всегда на месте.',
        image: isoBenchLvl2Img,
        fileName: 'iso_bench_lvl2_1796723053727.jpg',
      },
      {
        lineId: 'bench',
        tier: 3,
        name: 'Пост «Мастер-Слесарь»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Оснащённый верстак мастера',
        description:
          'Полноценное слесарное место со специнструментом, освещением и опытным мастером ручной доводки.',
        humorNote: 'Снимает фаску с закрытыми глазами и варит самый вкусный чай в цеху.',
        image: isoBenchImg,
        fileName: 'iso_bench_fitter_1796660379722.jpg',
      },
      {
        lineId: 'bench',
        tier: 4,
        name: 'Кобот-кабина «Финиш-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Стеклянный колпак + кобот-полировщик',
        description:
          'Белоснежная герметичная ячейка доводки с панорамным стеклом, сенсорной панелью и шустрым оранжевым коботом.',
        humorNote: 'Ни пылинки на столе — кобот сам убирает стружку и никогда не царапает корпус.',
        image: isoBenchLvl4Img,
        fileName: 'iso_bench_lvl4_1796723054841.jpg',
      },
      {
        lineId: 'bench',
        tier: 5,
        name: 'Робо-финиш «Блеск-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Две роборуки + голо-чертёж',
        description:
          'Капсула точной финишной обработки: две микро-роборуки полируют левитирующий корпус по голографической схеме.',
        humorNote: 'Детали выходят настолько блестящими, что директор использует их вместо зеркала.',
        image: isoBenchLvl5Img,
        fileName: 'iso_bench_lvl5_1796713154871.jpg',
      },
    ],
  },
  {
    lineId: 'test',
    category: 'support',
    areaId: 'area-test',
    title: 'Испытательный стенд',
    subtitle: 'От ручного пресса и манометров до голографической камеры испытаний',
    tiers: [
      {
        lineId: 'test',
        tier: 1,
        name: 'Стол испытаний «Пресс-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Ручной пресс и манометры',
        description:
          'Деревянный стол с ручным гидравлическим прессом, двумя латунными манометрами, аналоговым мультиметром и тисками.',
        humorNote: 'Стрелки дрожат так, что кажется, будто деталь дышит.',
        image: isoTestLvl1Img,
        fileName: 'iso_test_lvl1_new.jpg',
      },
      {
        lineId: 'test',
        tier: 2,
        name: 'Угол «Осциллограф-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Гидропресс и ЭЛТ-осциллограф',
        description:
          'Цеховой угол с гидравлическим прессом, ламповым осциллографом, настенными манометрами и гранитной плитой.',
        humorNote: 'Зелёная синусоида завораживает всех, кто проходит мимо.',
        image: isoTestLvl2Img,
        fileName: 'iso_test_lvl2_new.jpg',
      },
      {
        lineId: 'test',
        tier: 3,
        name: 'Стенд «Пресс-3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Гидропресс и осциллограф',
        description:
          'Испытательный угол с мощным гидравлическим прессом, манометрами и осциллографом. Деталь проверяется под нагрузкой.',
        humorNote: 'Пресс гудит так, что в ОТК слышно, что партия уже на подходе.',
        image: isoTestLvl3Img,
        fileName: 'iso_test_lvl3_new.jpg',
      },
      {
        lineId: 'test',
        tier: 4,
        name: 'КИМ «Микрон-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Координатная машина с лазером',
        description:
          'Высокоточная координатно-измерительная машина с лазерным щупом и оператором у голографического экрана.',
        humorNote: 'Измеряет деталь быстрее, чем директор успевает спросить «ну как?».',
        image: isoTestLvl4Img,
        fileName: 'iso_test_lvl4_new.jpg',
      },
      {
        lineId: 'test',
        tier: 5,
        name: 'Камера «Голо-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Голографическая испытательная камера',
        description:
          'Футуристическая камера с голографическим куполом, лазерным сканированием и панелями с осциллограммами.',
        humorNote: 'Деталь внутри купола выглядит как экспонат в музее будущего.',
        image: isoTestLvl5Img,
        fileName: 'iso_test_lvl5_new.jpg',
      },
    ],
  },
  {
    lineId: 'qc',
    category: 'support',
    areaId: 'area-final',
    title: 'Окончательный контроль',
    subtitle: 'От стола с лупой и красной печатью до голографической приёмки',
    tiers: [
      {
        lineId: 'qc',
        tier: 1,
        name: 'Стол ОТК «Лупа-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Лупа, весы и штамп',
        description:
          'Деревянный стол приёмки с лупой на кронштейне, чашечными весами, журналом и красной печатью.',
        humorNote: 'Штамп «ГОДЕН» ставится с таким стуком, что слышно даже в бухгалтерии.',
        image: isoFinalLvl1Img,
        fileName: 'iso_final_lvl1_new.jpg',
      },
      {
        lineId: 'qc',
        tier: 2,
        name: 'Угол ОТК «Калибр-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Лампа, штангенциркуль и лотки',
        description:
          'Цеховой угол окончательного контроля с лампой-лупой, лотками деталей, штангенциркулем и штампом.',
        humorNote: 'Контролёр находит царапину раньше, чем мастер успевает сказать «готово».',
        image: isoFinalLvl2Img,
        fileName: 'iso_final_lvl2_new.jpg',
      },
      {
        lineId: 'qc',
        tier: 3,
        name: 'Стол ОТК «Штамп-3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Приёмка: лупа, журнал и красная печать',
        description:
          'Стол окончательного контроля с лупой, журналом приёмки, штангенциркулем и красным штампом «ГОДЕН».',
        humorNote: 'Штамп ставится так громко, что в соседнем цехе думают, что это пресс.',
        image: isoFinalLvl3Img,
        fileName: 'iso_final_lvl3_new.jpg',
      },
      {
        lineId: 'qc',
        tier: 4,
        name: 'Кабина «Микрон-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Лазерный микрометр и голограмма',
        description:
          'Кабина визуального контроля с лазерным микрометром, голографической проекцией детали и столом приёмки.',
        humorNote: 'Голограмма показывает царапину раньше, чем контролёр берёт лупу.',
        image: isoFinalLvl4Img,
        fileName: 'iso_final_lvl4_new.jpg',
      },
      {
        lineId: 'qc',
        tier: 5,
        name: 'Приёмка «Голо-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Голографическая приёмка',
        description:
          'Футуристический стол окончательного контроля с парящей моделью детали, лазерным кольцом и цифровым штампом.',
        humorNote: 'Штамп «ГОДЕН» теперь светится — и всё равно слышно на весь цех.',
        image: isoFinalLvl5Img,
        fileName: 'iso_final_lvl5_new.jpg',
      },
    ],
  },
  {
    lineId: 'warehouse',
    category: 'support',
    areaId: 'area-fg',
    title: 'Склад готовой продукции',
    subtitle: 'От деревянного навеса с двуколкой до автоматического дрон-хаба отгрузки',
    tiers: [
      {
        lineId: 'warehouse',
        tier: 1,
        name: 'Навес «Амбар-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Деревянные ящики и двуколка',
        description:
          'Уютный дощатый склад под шиферным навесом с фонарём, сколоченными ящиками, поддоном и красной ручной тележкой.',
        humorNote: 'Кладовщик знает каждый ящик в лицо и пересчитывает их под светом фонаря.',
        image: isoWarehouseLvl1Img,
        fileName: 'iso_warehouse_lvl1_1796713160814.jpg',
      },
      {
        lineId: 'warehouse',
        tier: 2,
        name: 'Сектор «Стеллаж-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Паллетные стеллажи, весы и рохля',
        description:
          'Сине-оранжевые металлические стеллажи, пронумерованные контейнеры, напольные весы и шустрый кладовщик с жёлтой рохлей.',
        humorNote: 'Взвешивает поддон с точностью до грамма, чтобы ни одна гайка не сбежала.',
        image: isoWarehouseLvl2Img,
        fileName: 'iso_warehouse_lvl2_1796723057847.jpg',
      },
      {
        lineId: 'warehouse',
        tier: 3,
        name: 'Склад «Логист-3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Стеллажи и рохля (+360 мин)',
        description:
          'Организованный цеховой склад готовой продукции с паллетами, маркированными ящиками и гидравлической тележкой.',
        humorNote: 'Готовые заказы ждут отгрузку ровно 360 минут — ни минутой раньше!',
        image: isoWarehouseImg,
        fileName: 'iso_warehouse_fg_1796660396018.jpg',
      },
      {
        lineId: 'warehouse',
        tier: 4,
        name: 'АСХ «Шаттл-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Рельсовый AGV-шаттл и лазерный сканер',
        description:
          'Высотный алюминиевый склад с умными контейнерами, автономным рельсовым шаттлом и конвейерной аркой штрих-кодов.',
        humorNote: 'Шаттл мчится по рельсам бесшумно, а накладные подписываются в один клик.',
        image: isoWarehouseLvl4Img,
        fileName: 'iso_warehouse_lvl4_1796723061330.jpg',
      },
      {
        lineId: 'warehouse',
        tier: 5,
        name: 'Дрон-хаб «Орбита-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Смарт-ячейки и грузовые дроны',
        description:
          'Высотный роботизированный склад со светящимися шестиугольными капсулами, автономными роверами и квадро-дроном доставки.',
        humorNote: 'Дрон доставляет ящик заказчику так тихо, что курьер остаётся без чаевых.',
        image: isoWarehouseLvl5Img,
        fileName: 'iso_warehouse_lvl5_1796713159784.jpg',
      },
    ],
  },
  {
    lineId: 'office',
    category: 'support',
    areaId: 'office',
    title: 'Кабинет директора (Штаб управления)',
    subtitle: 'От тесной бытовки мастера со счётами до орбитального командного мостика с робо-бариста',
    tiers: [
      {
        lineId: 'office',
        tier: 1,
        name: 'Каморка мастера «Старт-1»',
        tierLabel: 'Уровень 1 · Базовый',
        eraLabel: 'Счёты, дисковый телефон и лампочка',
        description:
          'Уютный кирпично-фанерный угол в цеху: потрёпанный стол, табуретка, зелёный термос, дисковый телефон, счёты и кактус в консервной банке.',
        humorNote: 'Главный финансовый инструмент — счёты и железная шкатулка под столом.',
        image: isoOfficeLvl1Img,
        fileName: 'iso_office_lvl1_1796723726078.jpg',
      },
      {
        lineId: 'office',
        tier: 2,
        name: 'Контора цеха «План-2»',
        tierLabel: 'Уровень 2 · Цеховой',
        eraLabel: 'Печатная машинка, калькулятор и картотека',
        description:
          'Крепкая контора начальника с окном в цех, пробковой доской планов, картотекой папок, вентилятором и заварочным чайником.',
        humorNote: 'Картотека трещит от заказов, а чайник закипает ровно к началу смены.',
        image: isoOfficeLvl2Img,
        fileName: 'iso_office_lvl2_1796723726251.jpg',
      },
      {
        lineId: 'office',
        tier: 3,
        name: 'Кабинет директора «Классик-3»',
        tierLabel: 'Уровень 3 · Флагман',
        eraLabel: 'Дубовый стол, зелёная лампа и сейф',
        description:
          'Солидный директорский кабинет с дубовым столом, зелёной лампой, красной печатью, ароматным эспрессо и надёжным стальным сейфом.',
        humorNote: 'Красная печать «В ЦЕХ!» работает быстрее любого приказа.',
        image: isoDirectorOfficeImg,
        fileName: 'iso_director_office_1796660687342.jpg',
      },
      {
        lineId: 'office',
        tier: 4,
        name: 'Штаб корпорации «Правление-4»',
        tierLabel: 'Уровень 4 · Суперсовременный',
        eraLabel: 'Панорамное стекло, KPI-стена и кофемашина',
        description:
          'Дизайнерский кабинет из ореха и стекла с видом на робо-цех, изогнутыми мониторами, биометрическим сейфом, бонсаем и хромированной кофемашиной.',
        humorNote: 'Директор пьёт идеальный капучино, наблюдая за ростом графиков в прямом эфире.',
        image: isoOfficeLvl4Img,
        fileName: 'iso_office_lvl4_1796723729822.jpg',
      },
      {
        lineId: 'office',
        tier: 5,
        name: 'Командный мостик «Орбита-5»',
        tierLabel: 'Уровень 5 · Футуристический',
        eraLabel: 'Голо-макет завода, квантовый сейф и дрон-бариста',
        description:
          'Футуристический панорамный мостик с парящей консолью, золотой 3D-голограммой завода, квантовым сейфом и летающим мини-дроном с кружкой кофе.',
        humorNote: 'Дрон-официант подаёт кофе без расплёскивания даже в невесомости.',
        image: isoOfficeLvl5Img,
        fileName: 'iso_office_lvl5_1796723734181.jpg',
      },
    ],
  },
];

export const GAME_IMAGES = {
  cnc: isoCncImg,
  latheLvl1: isoLatheLvl1Img,
  latheLvl2: isoLatheLvl2Img,
  latheLvl3: isoCncImg,
  latheLvl4: isoLatheLvl4Img,
  latheLvl5: isoLatheLvl5Img,
  mill: isoMillImg,
  millLvl1: isoMillLvl1Img,
  millLvl2: isoMillLvl2Img,
  millLvl3: isoMillImg,
  millLvl4: isoMillLvl4Img,
  millLvl5: isoMillLvl5Img,
  heat: isoFurnaceImg,
  furnaceLvl1: isoFurnaceLvl1Img,
  furnaceLvl2: isoFurnaceLvl2Img,
  furnaceLvl3: isoFurnaceImg,
  furnaceLvl4: isoFurnaceLvl4Img,
  furnaceLvl5: isoFurnaceLvl5Img,
  bench: isoBenchImg,
  benchLvl1: isoBenchLvl1Img,
  benchLvl2: isoBenchLvl2Img,
  benchLvl3: isoBenchImg,
  benchLvl4: isoBenchLvl4Img,
  benchLvl5: isoBenchLvl5Img,
  qc: isoQcImg,
  qcLvl1: isoQcLvl1Img,
  qcLvl2: isoQcLvl2Img,
  qcLvl3: isoQcImg,
  qcLvl4: isoQcLvl4Img,
  qcLvl5: isoQcLvl5Img,
  warehouse: isoWarehouseImg,
  warehouseLvl1: isoWarehouseLvl1Img,
  warehouseLvl2: isoWarehouseLvl2Img,
  warehouseLvl3: isoWarehouseImg,
  warehouseLvl4: isoWarehouseLvl4Img,
  warehouseLvl5: isoWarehouseLvl5Img,
  directorOffice: isoDirectorOfficeImg,
  officeLvl1: isoOfficeLvl1Img,
  officeLvl2: isoOfficeLvl2Img,
  officeLvl3: isoDirectorOfficeImg,
  officeLvl4: isoOfficeLvl4Img,
  officeLvl5: isoOfficeLvl5Img,
} as const;

/**
 * Resolves exact or nearest available tier asset for any workshop line.
 */
export function resolveTieredMachineAsset(
  lineId: MachineLineId,
  requestedTier: MachineTier
): MachineTierAsset | null {
  const line = MACHINE_TIER_CATALOG.find((l) => l.lineId === lineId);
  if (!line || line.tiers.length === 0) return null;
  const exact = line.tiers.find((t) => t.tier === requestedTier);
  if (exact) return exact;
  // Nearest tier fallback (e.g. L2 -> L3 or L4 -> L5 for 3-stage support areas)
  let best = line.tiers[0];
  let bestDist = Math.abs(best.tier - requestedTier);
  for (const item of line.tiers) {
    const d = Math.abs(item.tier - requestedTier);
    if (d < bestDist || (d === bestDist && item.tier > best.tier)) {
      best = item;
      bestDist = d;
    }
  }
  return best;
}

export function getTieredMachineImage(lineId: MachineLineId, tier: MachineTier): string {
  return resolveTieredMachineAsset(lineId, tier)?.image ?? isoCncImg;
}

export interface AreaDioramaVisual {
  image: string;
  objectPosition: string;
  nickName: string;
  accentHex: string;
  tier?: MachineTier;
}

/**
 * Resolves any catalog areaId to its warm isometric miniature diorama illustration & framing,
 * supporting preview selection of Levels 1–5 across all 7 shopfloor areas.
 */
export function getAreaDioramaVisual(
  areaId: string,
  areaName: string,
  tiers: MachineTierPreviewMap = DEFAULT_MACHINE_TIERS
): AreaDioramaVisual {
  const id = areaId.toLowerCase();
  const name = areaName.toLowerCase();

  if (id.includes('cnc') || name.includes('чпу') || name.includes('токар')) {
    const asset = resolveTieredMachineAsset('lathe', tiers.lathe);
    return {
      image: asset?.image ?? isoCncImg,
      objectPosition: 'center center',
      nickName: `Токарка · Ур.${asset?.tier ?? tiers.lathe}`,
      accentHex: '#38bdf8',
      tier: asset?.tier ?? tiers.lathe,
    };
  }
  if (id.includes('mill') || name.includes('фрез')) {
    const asset = resolveTieredMachineAsset('mill', tiers.mill);
    return {
      image: asset?.image ?? isoMillImg,
      objectPosition: 'center center',
      nickName: `Фрезеровка · Ур.${asset?.tier ?? tiers.mill}`,
      accentHex: '#22d3ee',
      tier: asset?.tier ?? tiers.mill,
    };
  }
  if (id.includes('heat') || name.includes('терм') || name.includes('печ')) {
    const asset = resolveTieredMachineAsset('furnace', tiers.furnace);
    return {
      image: asset?.image ?? isoFurnaceImg,
      objectPosition: 'center 52%',
      nickName: `Печь · Ур.${asset?.tier ?? tiers.furnace}`,
      accentHex: '#fb923c',
      tier: asset?.tier ?? tiers.furnace,
    };
  }
  if (id.includes('bench') || name.includes('слесар')) {
    const asset = resolveTieredMachineAsset('bench', tiers.bench);
    return {
      image: asset?.image ?? isoBenchImg,
      objectPosition: 'center 48%',
      nickName: `Слесарка · Ур.${asset?.tier ?? tiers.bench}`,
      accentHex: '#fbbf24',
      tier: asset?.tier ?? tiers.bench,
    };
  }
  // Испытания и окончательный контроль — два разных участка с разными наборами
  // картинок. Раньше оба брали линию 'qc', и на схеме цеха стояла одна и та же
  // картинка: участки выглядели одним и тем же местом.
  if (id.includes('test') || name.includes('испыт') || name.includes('стенд')) {
    const asset = resolveTieredMachineAsset('test', tiers.qc);
    const resolvedTier = asset?.tier ?? tiers.qc;
    return {
      image: asset?.image ?? isoTestLvl3Img,
      objectPosition: resolvedTier === 3 ? '28% 50%' : 'center 48%',
      nickName: `Стенд · Ур.${resolvedTier}`,
      accentHex: '#c084fc',
      tier: resolvedTier,
    };
  }
  if (id.includes('final') || name.includes('отк') || name.includes('приём') || name.includes('контрол')) {
    const asset = resolveTieredMachineAsset('qc', tiers.qc);
    const resolvedTier = asset?.tier ?? tiers.qc;
    return {
      image: asset?.image ?? isoFinalLvl3Img,
      objectPosition: resolvedTier === 3 ? '76% 45%' : 'center 52%',
      nickName: `ОТК · Ур.${resolvedTier}`,
      accentHex: '#a78bfa',
      tier: resolvedTier,
    };
  }
  const whAsset = resolveTieredMachineAsset('warehouse', tiers.warehouse);
  const whTier = whAsset?.tier ?? tiers.warehouse;
  return {
    image: whAsset?.image ?? isoWarehouseImg,
    objectPosition: 'center 52%',
    nickName: `Склад · Ур.${whTier}`,
    accentHex: '#34d399',
    tier: whTier,
  };
}

/**
 * Resolves equipment catalog machine types to their miniature illustration for the Director's Shop.
 */
export function getMachinePurchaseImage(typeId: string, areaId: string): string {
  const key = `${typeId} ${areaId}`.toLowerCase();
  if (key.includes('heat') || key.includes('печ') || key.includes('терм')) return isoFurnaceImg;
  if (key.includes('mill') || key.includes('фрез')) return isoMillImg;
  if (key.includes('cnc') || key.includes('чпу') || key.includes('токар')) return isoCncImg;
  if (key.includes('bench') || key.includes('слесар')) return isoBenchImg;
  return isoQcImg;
}

/**
 * Playful, factory-authentic humor quips driven strictly by real simulation telemetry.
 * Zero fabricated equipment breakdowns!
 */
export function getAreaHumorQuip(
  aSnap: AreaSnapshot,
  minute: number
): {
  text: string;
  mood: 'chill' | 'busy' | 'jam' | 'hot';
} {
  const id = aSnap.area.areaId;
  const q = aSnap.queuedParts.length;
  const p = aSnap.processingParts.length;
  const isWarehouse = aSnap.area.role === 'warehouse';

  if (isWarehouse) {
    if (aSnap.stockParts.length >= 6) {
      return {
        text: 'Ящики до потолка! Когда уже фура заберёт?',
        mood: 'busy',
      };
    }
    if (aSnap.stockParts.length > 0) {
      return {
        text: `На отгрузку ${aSnap.stockParts.length} шт. — пакуем с бантиком!`,
        mood: 'busy',
      };
    }
    return {
      text: 'Склад сияет чистотой. Кладовщик пьёт чай.',
      mood: 'chill',
    };
  }

  if (id === 'area-heat') {
    const cap = aSnap.machines.reduce((acc, m) => acc + (m.resource.chargePieces ?? 8), 0);
    if (p > 0 && q >= 4) {
      return {
        text: `Печь греется 1440 мин, а на пороге уже ${q} мёрзнут!`,
        mood: 'jam',
      };
    }
    if (p > 0) {
      return {
        text: `Запекаем ${p}/${cap} шт. — как пирожки, только из стали!`,
        mood: 'hot',
      };
    }
    if (q > 0) {
      return {
        text: 'Очередь у заслонки — пора разжигать!',
        mood: 'jam',
      };
    }
    return {
      text: 'Печка остыла. Маршмеллоу жарить не на чем.',
      mood: 'chill',
    };
  }

  if (q >= 5) {
    const jamLines = [
      `Пробка на ${q} шт.! Срочно нужен ещё станок или кофе!`,
      `Тележки в три ряда (${q} шт.) — кладовщик в шоке!`,
      `Узкое горлышко! ${q} деталей спорят, кто первый.`,
    ];
    return {
      text: jamLines[Math.floor(minute / 90) % jamLines.length],
      mood: 'jam',
    };
  }

  if (q >= 2) {
    return {
      text: `На входе ${q} шт. — мастера крутят без перекура!`,
      mood: 'busy',
    };
  }

  if (p > 0) {
    if (id === 'area-cnc-turn') {
      return { text: 'Стружка летит веером! ЧПУ поёт как скрипка.', mood: 'busy' };
    }
    if (id === 'area-mill') {
      return { text: 'Фреза снимает ровно до микрона. Красота!', mood: 'busy' };
    }
    if (id === 'area-bench') {
      return { text: 'Напильником «вжик-вжик» — и блестит как зеркало!', mood: 'busy' };
    }
    if (id === 'area-test') {
      return { text: 'Стрелки на приборах в норме! Испытание идёт.', mood: 'busy' };
    }
    if (id === 'area-final') {
      return { text: 'Лупа наведена: ищем хоть одну лишнюю царапину!', mood: 'busy' };
    }
    return { text: 'Работа кипит на полных оборотах!', mood: 'busy' };
  }

  const idleMap: Record<string, string> = {
    'area-cnc-turn': 'Станки свободны — оператор полирует кнопки.',
    'area-mill': 'Тишина у фрезера. Втулки проехали мимо!',
    'area-bench': 'Слесари пьют чай с баранками и ждут тележку.',
    'area-test': 'Стенд дремлет, осциллограф рисует ровную линию.',
    'area-final': 'ОТК скучает со штампом в руке.',
  };

  return {
    text: idleMap[id] ?? 'Участок отдыхает — ждём следующую партию.',
    mood: 'chill',
  };
}

/**
 * Playful Director Office status note strictly based on visible office numbers (no shopfloor leaks!).
 */
export function getDirectorMoodQuip(office: OfficeState): {
  title: string;
  quote: string;
  moodColor: string;
} {
  if (office.money.balance < 0) {
    return {
      title: 'Касса в минусе!',
      quote: 'Кофе стал крепче вдвое. Пора закрывать заказы и пополнять сейф!',
      moodColor: 'text-orange-300',
    };
  }
  if (office.orders.filter((o) => o.phase === 'taken').length > 0) {
    return {
      title: 'Бумаги на подписи!',
      quote: 'Заказ уже взят, но ещё лежит на столе — нажмите «Запустить», пусть цех крутится!',
      moodColor: 'text-amber-300',
    };
  }
  if (office.offers.length === 0) {
    return {
      title: 'Стол расчищен',
      quote: 'Все папки разобраны! Можно закрывать смену (+720 мин) и пить заслуженный эспрессо.',
      moodColor: 'text-emerald-300',
    };
  }
  if (office.outcome && office.outcome.onTime >= 2) {
    return {
      title: 'Завод-красавец!',
      quote: `Уже ${office.outcome?.onTime ?? 0} заказов сдано в срок! Кактус на окне даже зацвёл от гордости.`,
      moodColor: 'text-emerald-300',
    };
  }
  if (office.money.balance >= 180_000) {
    return {
      title: 'Сейф приятно тяжёлый',
      quote: 'Бюджет бодрый! Может, прикупить свежий ЧПУ или вторую печь в каталоге?',
      moodColor: 'text-amber-200',
    };
  }
  return {
    title: 'Рабочее утро директора',
    quote: 'В цех до решения не подглядываем — рулим по срокам, марже и загрузке! Разбор откроем после смены.',
    moodColor: 'text-amber-200',
  };
}

/**
 * Cute miniature vector icon representing the actual mechanical part type:
 * тип-1 (Вал / Shaft), тип-2 (Корпус / Housing), тип-3 (Втулка / Bushing)
 */
export const MiniaturePartIcon: React.FC<{
  typeId: string;
  color: string;
  size?: number;
  className?: string;
}> = ({ typeId, color, size = 18, className = '' }) => {
  const key = typeId.toLowerCase();

  // тип-2: Корпус (blocky cast flange housing)
  if (key.includes('2') || key.includes('корп')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <rect
          x="3"
          y="6"
          width="18"
          height="12"
          rx="2.5"
          fill={color}
          fillOpacity="0.28"
          stroke={color}
          strokeWidth="2"
        />
        <circle cx="12" cy="12" r="3.2" fill="#1A1715" stroke={color} strokeWidth="1.8" />
        <circle cx="6.2" cy="9" r="1" fill={color} />
        <circle cx="17.8" cy="9" r="1" fill={color} />
        <circle cx="6.2" cy="15" r="1" fill={color} />
        <circle cx="17.8" cy="15" r="1" fill={color} />
      </svg>
    );
  }

  // тип-3: Втулка (ring bushing)
  if (key.includes('3') || key.includes('втул')) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="12"
          r="8"
          fill={color}
          fillOpacity="0.28"
          stroke={color}
          strokeWidth="2.2"
        />
        <circle cx="12" cy="12" r="3.6" fill="#1A1715" stroke={color} strokeWidth="1.8" />
        <path d="M12 4v2.5M12 17.5V20" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }

  // тип-1 (default): Вал (stepped steel shaft)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.5 9.5h4v-2h11v2h4v5h-4v2h-11v-2h-4v-5z"
        fill={color}
        fillOpacity="0.3"
        stroke={color}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <line x1="9" y1="8" x2="9" y2="16" stroke={color} strokeWidth="1.4" strokeOpacity="0.7" />
      <line x1="15" y1="8" x2="15" y2="16" stroke={color} strokeWidth="1.4" strokeOpacity="0.7" />
    </svg>
  );
};

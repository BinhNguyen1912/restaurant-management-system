import { createZodDto } from 'nestjs-zod'

import {
  CloseStocktakeSchema,
  ListStocktakeQuerySchema,
  ListWasteQuerySchema,
  OpenStocktakeSchema,
  RecordCountsSchema,
  RecordWasteSchema,
  StocktakeParamSchema,
  WasteReportQuerySchema,
} from '@/routes/stocktake/stocktake.model'

export class OpenStocktakeDTO extends createZodDto(OpenStocktakeSchema) {}
export class StocktakeParamDTO extends createZodDto(StocktakeParamSchema) {}
export class RecordCountsDTO extends createZodDto(RecordCountsSchema) {}
export class CloseStocktakeDTO extends createZodDto(CloseStocktakeSchema) {}
export class ListStocktakeQueryDTO extends createZodDto(ListStocktakeQuerySchema) {}
export class RecordWasteDTO extends createZodDto(RecordWasteSchema) {}
export class ListWasteQueryDTO extends createZodDto(ListWasteQuerySchema) {}
export class WasteReportQueryDTO extends createZodDto(WasteReportQuerySchema) {}

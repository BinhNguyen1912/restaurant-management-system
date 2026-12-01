import { createZodDto } from 'nestjs-zod'
import {
  ReservationBaseQuerySchema,
  reservationBodySchema,
  reservationIncludeUrlVnpaySchema,
  ReservationParamsSchema,
  ReservationUnionSchema,
  StaffReservationQuerySchema,
} from './reservation.model'
import { ReservationSchema } from '@/shared/models/shared-reservation.model'

export class ReservationBodyDTO extends createZodDto(reservationBodySchema) {}
export class ReservationDTO extends createZodDto(ReservationSchema) {}
export class ReservationResIncludeUrlDTO extends createZodDto(reservationIncludeUrlVnpaySchema) {}
export class ReservationCustomerQueryDTO extends createZodDto(ReservationBaseQuerySchema) {}
export class StaffReservationQueryDTO extends createZodDto(StaffReservationQuerySchema) {}
export class ReservationParamsDTO extends createZodDto(ReservationParamsSchema) {}

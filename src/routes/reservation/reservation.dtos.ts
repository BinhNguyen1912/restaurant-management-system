import { createZodDto } from 'nestjs-zod'
import {
  publicAvailabilityQuerySchema,
  publicReservationBodySchema,
  publicReservationResSchema,
  ReservationBaseQuerySchema,
  reservationBodySchema,
  reservationIncludeUrlVnpaySchema,
  ReservationParamsSchema,
  ReservationUnionSchema,
  StaffReservationQuerySchema,
} from './reservation.model'
import { ReservationSchema } from '@/shared/models/shared-reservation.model'

export class ReservationBodyDTO extends createZodDto(reservationBodySchema) {}
export class PublicReservationBodyDTO extends createZodDto(publicReservationBodySchema) {}
export class PublicAvailabilityDTO extends createZodDto(publicAvailabilityQuerySchema) {}
export class PublicReservationResDTO extends createZodDto(publicReservationResSchema) {}
export class ReservationDTO extends createZodDto(ReservationSchema) {}
export class ReservationResIncludeUrlDTO extends createZodDto(reservationIncludeUrlVnpaySchema) {}
export class ReservationCustomerQueryDTO extends createZodDto(ReservationBaseQuerySchema) {}
export class StaffReservationQueryDTO extends createZodDto(StaffReservationQuerySchema) {}
export class ReservationParamsDTO extends createZodDto(ReservationParamsSchema) {}

import { Module } from '@nestjs/common'
import { ReservationController } from './reservation.controller'
import { ReservationRepo } from './reservation.repo'
import { ReservationCustomerService } from './reservation-customer.service'
import { ReservationManageService } from './reservation-manage.service'
import { ReservationCustomerController } from './reservation-customer.controller'
import { ReservationPublicController } from './reservation-public.controller'
import { PublicReservationService } from './reservation-public.service'

@Module({
  controllers: [ReservationController, ReservationCustomerController, ReservationPublicController],
  providers: [ReservationRepo, ReservationCustomerService, ReservationManageService, PublicReservationService],
})
export class ReservationModule {}

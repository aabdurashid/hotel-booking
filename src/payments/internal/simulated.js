import { PaymentStatus } from '../index.js';

export class SimulatedPaymentService {
    takeDeposit(reservationId, amount) {
        return amount > 0
            ? PaymentStatus.Paid
            : PaymentStatus.Declined;
    }
}
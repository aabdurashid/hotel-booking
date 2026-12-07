export const PaymentStatus = Object.freeze({
    Paid: 'Paid',
    Declined: 'Declined'
});

// Payments public contract.
export class PaymentService {
    pay(reservationId, amount) {
        throw new Error('PaymentService.pay() must be implemented');
    }
}
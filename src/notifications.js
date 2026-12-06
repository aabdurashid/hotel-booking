// BookingService uchun xabarnoma yuborish shartnomasi.
// Har qanday notification sender ushbu metodni taqdim etishi kerak:
// sendConfirmation(reservation)

// Email orqali tasdiqlash xabarnomasi yuboruvchi class.
export class EmailNotificationSender {
    sent = 0;

    sendConfirmation(reservation) {
        this.sent += 1;
    }
}

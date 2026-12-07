export class SmsNotificationSender {
    sent = 0;

    sendConfirmation(confirmation) {
        this.sent += 1;
    }
}

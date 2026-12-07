export class EmailNotificationSender {
    sent = 0;

    sendConfirmation(confirmation) {
        this.sent += 1;
    }
}

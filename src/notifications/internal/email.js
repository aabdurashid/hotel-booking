// Simulated: counts the messages it would send and needs no network.
//
// sendSeconds makes it as slow as a real mail server. P10 Step 1 turns it up to one second, which
// is how a booking that does well under a millisecond of work becomes a one-second request.
const wait = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

export class EmailNotificationSender {
    sent = 0;

    constructor(sendSeconds = 0) {
        this.sendSeconds = sendSeconds;
    }

    async sendConfirmation(confirmation) {
        if (this.sendSeconds) await wait(this.sendSeconds * 1000);
        this.sent += 1;
    }
}

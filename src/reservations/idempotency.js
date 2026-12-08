// P11: the store of idempotency keys. JavaScript has no interface keyword, so the contract is
// written down here and every key store keeps to it:
//
//   claim(key, requestHash)          try to claim the key, and answer with a KeyClaim. The key is
//                                    the primary key of its table, so a second claim collides in
//                                    the database rather than in application code - which is also
//                                    what makes two SIMULTANEOUS attempts safe: the second waits
//                                    for the first transaction to finish before it finds out
//   complete(key, reservationId)     the booking succeeded: record which reservation this key
//                                    produced
//   release(key)                     the booking was refused, so the key must not stay behind: a
//                                    later attempt has to be free to try again. A rolled-back
//                                    transaction would also undo the claim - this is the orderly
//                                    case, where nothing crashed and the server simply answered 409
//
// A store may answer with a Promise (a database does); the API awaits it.
//
// It lives in the Reservations module, next to the reservations themselves, for one reason: the key
// and the booking must be written in the SAME transaction, and two modules holding two database
// connections cannot promise that. The key records which booking request produced which
// reservation, so this is its data.

// What the server found when it tried to claim a key.
//   claimed = true     nobody had used this key: this is a new request, so do the work
//   claimed = false    the key is already there, with the hash and the answer stored under it
export class KeyClaim {
    constructor(claimed, storedHash = null, storedReservationId = null) {
        Object.assign(this, { claimed, storedHash, storedReservationId });
        Object.freeze(this);
    }
}

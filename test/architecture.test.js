
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Module ichidagi importlarni topadi.
function importsOf(module) {
    const folder = path.join('src', module);

    return fs.readdirSync(folder, { recursive: true })
        .filter(name => name.endsWith('.js'))
        .flatMap(name => {
            const file = path.join(folder, name);
            const text = fs.readFileSync(file, 'utf8');

            return [...text.matchAll(/from\s+'([^']+)'/g)].map(([, specifier]) => {
                const [target, next] = path.relative(
                    'src',
                    path.resolve(path.dirname(file), specifier)
                ).split(path.sep);

                return {
                    file: file.split(path.sep).join('/'),
                    specifier,
                    module: target,
                    internal: next === 'internal'
                };
            });
        });
}

// 1. Reservations boshqa modullarning internal kodini ishlatmaydi.
test('Reservations uses only the public contracts of other modules', () => {
    for (const use of importsOf('reservations')) {
        assert.ok(
            use.module === 'reservations' || !use.internal,
            `${use.file} imports ${use.specifier}`
        );
    }
});

// 2. Rooms boshqa modullarga bog‘lanmaydi.
test('Rooms does not depend on any other module', () => {
    for (const use of importsOf('rooms')) {
        assert.ok(
            !['reservations', 'payments', 'notifications'].includes(use.module),
            `${use.file} imports ${use.specifier}`
        );
    }
});

// 3. Payments va Notifications Reservations ga bog‘lanmaydi.
test('Payments and Notifications do not depend on Reservations', () => {
    for (const use of [
        ...importsOf('payments'),
        ...importsOf('notifications')
    ]) {
        assert.notEqual(
            use.module,
            'reservations',
            `${use.file} imports ${use.specifier}`
        );
    }
});

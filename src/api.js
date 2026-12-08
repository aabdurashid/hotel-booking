// import fs from 'node:fs';
// import express from 'express';

// export function createApi(rooms, unitOfWork) {
//     const app = express();
//     app.use(express.json());

//     app.get('/openapi.yaml', (request, response) => {
//         response
//             .type('application/yaml')
//             .send(fs.readFileSync('docs/openapi.yaml', 'utf8'));
//     });

//     return app;
// }

import fs from 'node:fs';
import express from 'express';

export function createApi(rooms, unitOfWork) {
    const app = express();

    app.use(express.json());

    app.get('/openapi.yaml', (request, response) => {
        const yaml = fs.readFileSync('docs/openapi.yaml', 'utf8');

        response.status(200).send(`<pre>${yaml.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`);
    });

    app.get('/', (request, response) => {
        response.send('Hotel Booking API ishlayapti!');
    });

    return app;
}
# Setup
1. `npm install`, `psql $DATABASE_URL -f schema.sql`, copy `.env.example` to `.env`.
2. Apple: Apple Developer Program, create a Pass Type ID and certificate, export cert.pem and key.pem, add Apple's WWDR certificate as wwdr.pem. Put icon.png, icon@2x.png, logo.png in assets/.
3. Google: create an issuer in the Google Pay & Wallet Console, enable the Wallet API, save the service account key as certs/google.json and give that account access to the issuer. Request publishing access before real customers.
4. Serve over HTTPS, then `npm start`.
5. Open /owner.html to add a business, then /staff.html to scan.
Never commit certs/ or .env.

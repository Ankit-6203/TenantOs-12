
const bcrypt = require("bcrypt");

const SALT_ROUNDS = 12;

const hashPassword = async (password) => {
    if (typeof password !== "string" || password.length === 0) {
        throw new Error("Password must be a non-empty string");
    }

    return bcrypt.hash(password, SALT_ROUNDS);
};

const comparePassword = async (password, hashedPassword) => {
    if (
        typeof password !== "string" ||
        typeof hashedPassword !== "string"
    ) {
        return false;
    }

    return bcrypt.compare(password, hashedPassword);
};

module.exports = {
    hashPassword,
    comparePassword
};

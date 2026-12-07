export function ensureEnergy(state, now = Date.now(), max = 100) {
    const date = new Date(now), key = date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate();
    if (!state.energy || state.energy.day !== key)
        state.energy = { v: max, day: key };
    return state.energy;
}
export function spendEnergy(state, amount, now = Date.now(), max = 100) {
    const energy = ensureEnergy(state, now, max);
    if (energy.v < amount)
        return false;
    energy.v -= amount;
    return true;
}

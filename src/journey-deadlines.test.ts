import { expect, it } from 'vitest';
import { deadlineStatus, journeyDeadlines } from './journey-deadlines';

it('accepts arrivals exactly at the local deadlines and excludes arrivals later at either door', () => {
  const limits = journeyDeadlines('2027-01-18T14:30', '2027-01-24T16:35', 'home');
  const atDestination = Date.parse('2027-01-18T14:30:00Z');
  const atHome = Date.parse('2027-01-24T14:35:00Z');
  expect(deadlineStatus(limits, atDestination, atHome, 'home')).toBe('met');
  expect(deadlineStatus(limits, atDestination + 1, atHome, 'home')).toBe('destination_late');
  expect(deadlineStatus(limits, atDestination, atHome + 1, 'home')).toBe('return_late');
  expect(deadlineStatus(limits, atDestination, null, null)).toBe('unchecked');
});

it('checks the return destination and allows either when requested', () => {
  const arrival = Date.parse('2027-03-29T04:45:00Z');
  expect(deadlineStatus(journeyDeadlines('', '2027-03-29T07:45', 'work'), null, arrival, 'home')).toBe('wrong_place');
  expect(deadlineStatus(journeyDeadlines('', '2027-03-29T07:45', 'work'), null, arrival, 'work')).toBe('met');
  expect(deadlineStatus(journeyDeadlines('', '2027-03-29T07:45', 'either'), null, arrival, 'home')).toBe('met');
});

it('rejects reversed deadlines and ambiguous local times', () => {
  expect(journeyDeadlines('2027-01-18T16:00', '2027-01-18T17:00', 'home')).toBeNull();
  expect(journeyDeadlines('2027-10-31T01:30', '', 'home')).toBeNull();
});

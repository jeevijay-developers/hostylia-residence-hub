-- =============================================================================
-- CMP1: complaints are immutable once raised; priority is set by the database.
--
-- Owner decision (2026-12-09): "Complaints cannot be edited. Either their status can be changed or
-- the warden can be assigned. That's all. Priority will be decided automatically based on the
-- description. None of the users can edit the complaint once it is raised."
--
-- 1. fn_complaint_classify_priority(title, description, category default): a deterministic keyword
--    classifier (documented below). Pure function, no table access.
-- 2. trg_complaints_auto_priority (BEFORE INSERT): NEW.priority := the classifier's answer for every
--    insert, whoever inserts. A priority sent by a client is ignored.
--    BEFORE INSERT triggers fire in name order:
--      trg_complaints_auto_assign -> trg_complaints_auto_priority -> trg_complaints_number
--      -> trg_complaints_sla_due -> trg_complaints_stamp_reopened_at -> ...
--    so priority is final before the SLA trigger runs. fn_complaint_set_sla_due used to overwrite a
--    MEDIUM priority with the category default; that step moves into the classifier (the category
--    default is its baseline) and fn_complaint_set_sla_due now only sets sla_due_at.
-- 3. trg_complaints_immutable_content (BEFORE UPDATE): any change to a content column raises
--    42501 / HINT 'COMPLAINT_IMMUTABLE' for every caller with a request JWT: students, parents,
--    wardens, accountants, hostel admins, super admins, service_role (Edge Functions) and SECURITY
--    DEFINER RPCs called by any of them (the JWT stays on the session). The only exemption is a
--    session without any JWT (auth.role() IS NULL): migrations, the SQL console, pg_cron.
--    Content columns: tenant_id, property_id, block_id, room_id, bed_id, student_id, category_id,
--    complaint_number, title, description, priority, is_anonymous, created_by, created_at.
--    Still changeable through their existing paths and rules: status (transition / reopen / close
--    triggers), assigned_to / assigned_at, resolution_summary / resolved_at / resolved_by,
--    closed_at, reopen_until, reopened_at, sla_due_at / sla_breached_at, rating / rating_comment,
--    deleted_at / deleted_by (soft delete), updated_at. Comments and photos live in other tables.
--    One structural exception: deleting a block / room / bed runs the FK action ON DELETE SET NULL
--    on complaints.block_id / room_id / bed_id. That UPDATE comes from the referential-integrity
--    trigger (trigger depth > 1, running as the table owner) after the referenced row is gone, and
--    is let through so a hard delete of a room does not fail; nothing else can null a location.
--    This trigger is separate from fn_complaints_guard_self_update (owned by
--    20261208092800_security_hardening.sql) and composes with it.
-- 4. fn_admin_update_complaint (B22) keeps its signature (uuid, jsonb) but only changes status,
--    assigned_to and resolution_summary. The old content keys (title, description, category_id,
--    priority) and sla_due_at are still accepted when they repeat the stored value (older mobile
--    builds send a full form) and raise COMPLAINT_IMMUTABLE when they would change it.
-- 5. Capability 'CMP1' so web / mobile can hide their edit UI and priority pickers.
--
-- Keyword classifier. Text = lower(title || ' ' || description), whitespace collapsed, curly
-- apostrophes straightened; every pattern is a whole-word / whole-phrase regex (\m ... \M), never a
-- substring. Priority cannot be corrected after insert, so URGENT is reserved for genuine
-- emergencies and the lists prefer phrases over bare words that are often harmless
-- ("security deposit", "sick of", "no water pressure", "get current month receipt").
--
--   Step 0  Negations are removed: "no / not / without / never / isn't / wasn't / nothing like
--           (a / an / any) fire | smoke | sparks | shock | injury | danger | emergency | theft |
--           threat | ragging | harassment | violence | fight" is dropped, unless followed by
--           extinguisher / exit / alarm / escape / safety ("no fire extinguisher" stays a safety
--           issue). So "not an emergency" and "no fire, just a burnt smell" do not become URGENT,
--           while "no fire but lots of smoke" still does.
--   Step 1  Hard emergency -> URGENT, always (category default, finance words and scope words
--           cannot lower it):
--           fire / smoke / burning smell / smoking or melting socket, switch, wire; short circuit,
--           sparks, electric shock, electrocution, "getting / giving current", current coming from,
--           live / exposed / naked / hanging wires; gas leak / gas smell / smell of gas, LPG or
--           cylinder leak; harassment, assault, molestation, abuse, threat, violence, fight,
--           ragging, bullying, stalking, beating, slapping, eve-teasing, blackmail; theft, thief,
--           stole / stolen / steal, robbery, burglary, intruder, trespass, break-in, broke into;
--           security breach / threat / compromised; injury, bleeding, unconscious, fainted, passed
--           out, ambulance, (food) poisoning, chest pain, heart attack, can't breathe, seizure,
--           fracture, snake / dog bite; suicide, self-harm; several / many / N students (or people,
--           of us ...) sick / ill / vomiting; flooding, burst pipe, lift / elevator stuck, trapped,
--           locked inside a lift / bathroom; ceiling / roof / wall / balcony / stairs collapsed or
--           fallen, (ceiling) fan fell.
--   Step 2  Finance words: deposit, refund, fee(s), invoice, payment, receipt, fined / fines /
--           late fine, charged / charges / extra charge, overcharged, dues, rent, bill(ing), GST,
--           UPI, transaction, deducted, penalty. When one is present (and no hard emergency):
--           the soft alarm words of step 4 and an unscoped outage of step 3 do not escalate, the
--           category default floor is capped at MEDIUM (a deposit question filed under the
--           URGENT "Security" category is still a finance query), and the finance word itself
--           counts as a MEDIUM match. "Security deposit refund pending" -> MEDIUM.
--   Step 3  Power / water outage, graded by the scope words around it:
--             outage  = no electricity / power / current / bijli, power or electricity cut / gone /
--                       off / not coming, power cut / outage / failure, blackout, load shedding;
--                       no (running / drinking) water (not "no water pressure"), water (supply)
--                       cut / stopped / not coming, water shortage, tank empty, taps dry.
--                       "no light(s)" / "lights gone" count only together with a hostel-wide scope.
--             hostel-wide (entire / whole hostel, building, PG, campus; all floors / blocks;
--                       every room / floor; everywhere; nobody has)       -> URGENT (even with a
--                                                                           finance word)
--             whole floor / block / wing (entire floor, block-wide, all rooms) -> HIGH
--             one fixture (one / a / single / the / my / this + socket, plug point, switch(board),
--                       light, bulb, tube light, fan, tap, shower, geyser, AC, cooler, heater ...;
--                       "my room's bulb")                                 -> no outage tier: a
--                                                                           local fault, MEDIUM
--             a room / bathroom / named floor or block (my room, the bathroom, room 204, 3rd
--                       floor, block B)                                   -> HIGH
--             no scope: finance word present -> no outage tier; power -> URGENT; water -> URGENT
--                       when it says supply / running / drinking water, since / for <time>,
--                       whole day, tank empty or "in the hostel", otherwise HIGH.
--           "No power in one socket" -> MEDIUM; "No water in entire hostel since morning" -> URGENT.
--   Step 4  Soft alarm words -> URGENT unless a finance word is present: unsafe, danger(ous),
--           emergency.
--   Step 5  Keyword tiers (the highest tier with a match wins; polite wording never pushes a real
--           fault down):
--     HIGH    hygiene / health risks, broken security fittings, leaks and blockages, outages of
--             hot water or internet: leak, overflow, blocked, clogged, sewage, drainage, no hot
--             water, geyser, toilet not working, broken lock / door / window, locked out, pests,
--             cockroach, rats, bed bugs, termites, insects, mosquito, snake, dirty / contaminated
--             water, stale, spoiled, rotten, worms, vomiting, diarrhoea, fever, sick (not "sick
--             of"), mould, fungus, CCTV, security guard, no security (not "no security deposit") /
--             no guard, guard missing / absent / asleep, security issue / concern / risk / problem /
--             lapse, no wifi / internet, wifi down; plus a HIGH outage from step 3. Bare
--             "security" / "guard" are not keywords.
--     MEDIUM  common maintenance: not working, broken, repair, fix, faulty, damaged, stuck, wifi,
--             internet, slow, fan, light, bulb, switch, socket, AC, cooler, heater, tap, shower,
--             flush, toilet, bathroom, sink, pipe, drain, water, cupboard, bed, mattress, chair,
--             table, door, window, curtain, cleaning, dirty, dust, garbage, smell, food, meal,
--             mess, laundry, noise, electricity, power, wiring; plus a finance word (step 2).
--     LOW     cosmetic / requests / suggestions: suggest, suggestion, would like, would be nice,
--             please / kindly add / provide / consider, feedback, idea, recommend, cosmetic,
--             paint, scratch, stain, minor, not urgent, no hurry, whenever possible, decoration,
--             colour, poster, notice board, variety, menu, improve, upgrade.
--   Category default priority (complaint_categories.default_priority) is the baseline / floor:
--     HIGH match   -> greatest(HIGH, floor)
--     MEDIUM match -> greatest(MEDIUM, floor)
--     LOW match    -> LOW (an explicit suggestion / cosmetic request), except that a HIGH or
--                     URGENT floor is kept (owners set those on purpose, e.g. Security)
--     no match     -> floor (MEDIUM when the category has none)
--     where floor = the category default, capped at MEDIUM when a finance word (step 2) or a
--     single fixture ("one socket", "a bulb", "one of the fans", "my room's bulb") is named: a
--     dead socket filed under the HIGH "Electrical" category is a local MEDIUM fault.
--
-- Error convention (contract 0.3): RAISE ... USING ERRCODE, HINT = machine code.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Classifier
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_complaint_classify_priority(
  _title text,
  _description text,
  _category_default text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  c_levels CONSTANT text[] := ARRAY['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
  -- Step 0: negated alarm words are removed before matching.
  c_negated CONSTANT text :=
    '\m(no|not|without|never|isn.?t|wasn.?t|nothing like) (an? |any )?'
    '(fire|smoke|sparks?|shock|injur\w*|danger\w*|emergenc\w*|theft|threat\w*|ragging|harass\w*'
    '|violence|fight\w*)\M'
    '(?! (extinguisher|exit|alarm|escape|safety))';
  -- Step 1: unambiguous safety / life / security emergencies.
  c_urgent CONSTANT text :=
    '\m(fire|on fire|smoke|burning smell|smell of burning'
    '|(smoking|burning|melting|melted) (socket|plug|switch\w*|wires?|wiring|board|meter|mcb)'
    '|short ?circuit\w*|sparks?|sparking|sparked|electric(al)? shock|electrocut\w*|shock from'
    '|(got|getting|gets|giving|gives|gave) (me |us |him |her )?(an? )?(electric(al)? )?shock'
    '|(got|getting|gets|giving|gives|gave) (me |us |him |her )?(electric )?current'
    '(?! (month|year|semester|status|bill|fee|fees|dues|rent|address|location|room))'
    '|current (is )?(coming|leaking|flowing) (from|in|through|out)'
    '|(live|exposed|naked|open|bare|hanging) (electric(al)? )?wires?'
    '|wires? (are |is )?(exposed|hanging|naked|melting|burning)'
    '|gas (leak\w*|smell\w*)|smell\w* (of |like )?gas|(lpg|cylinder) leak\w*|leaking gas'
    '|harass\w*|assault\w*|molest\w*|abus\w*|threat\w*|violen\w*|fight\w*|ragging|ragged|bully\w*'
    '|stalk\w*|beat(en|ing)? (me|him|her|us|them|up)|slapp\w*|eve.?teas\w*|blackmail\w*'
    '|theft|thief|thieves|stolen|stole|steal\w*|robbery|robbed|burglar\w*|intruders?|trespass\w*'
    '|break-?in|broke into|security (breach\w*|threat\w*|compromised)'
    '|injur\w*|bleeding|unconscious|fainted|fainting|passed out|ambulance|poison\w*|chest pain'
    '|heart attack|breathless\w*|can.?t breathe|cannot breathe|unable to breathe'
    '|difficulty (in )?breathing|seizures?|convuls\w*|fractur\w*|(snake|dog) ?bites?|bitten'
    '|suicid\w*|self-?harm\w*|(kill|hurt|harm) (my|him|her|them)sel(f|ves)|end (my|his|her) life'
    '|(many|several|multiple|lots of|so many|most|all|\d+|two|three|four|five) (of the )?'
    '(students|people|girls|boys|residents|of us)\M[^.]{0,20}\m(sick(?! of)|ill|unwell|vomit\w*|diarrh\w*)'
    '|flood\w*|burst pipe|pipe (has |is )?burst|(lift|elevator) (is )?stuck|stuck in (the )?(lift|elevator)'
    '|trapped|locked (inside|in (the )?(lift|elevator|bathroom|washroom|toilet))'
    '|(ceiling|roof|wall|plaster|balcony|stairs?|staircase|railing) (has |is )?(collapsed?|caved\w*|fell|falling|fallen)'
    '|(ceiling )?fan (has )?(fell|fallen|falling))\M';
  -- Step 2: finance / admin query words.
  c_finance CONSTANT text :=
    '\m(deposits?|refund\w*|fees?|invoices?|payments?|receipts?|fined|fines'
    '|(late|extra|wrong|heavy|unfair) fine|fine (of|amount|imposed|charged)|charged|charges'
    '|overcharg\w*|(extra|late|wrong|hidden|additional|excess) charge|dues|rent|rental|bills?'
    '|billing|gst|upi|transactions?|deduct\w*|penalt\w*)\M';
  -- Step 3: outages and their scope.
  c_power_out CONSTANT text :=
    '\m(no (electricity|power|current|bijli|electric supply|power supply)'
    '|(power|electricity|current|bijli) (supply )?(is |has |have |had |was )?'
    '(cut|gone|off|out|went off|not (there|available|coming))'
    '|power ?(cuts?|outages?|failures?|shutdown)|electricity (cuts?|outages?|failures?)'
    '|blackout|load ?shedding)\M';
  c_light_out CONSTANT text :=
    '\m(no lights?|lights? (are |is |have |has )?(gone|off|out|went off))\M';
  c_water_out CONSTANT text :=
    '\m(no (running |drinking |tap )?water(?! pressure)'
    '|water (supply )?(is |has |have |was )?(cut|gone|off|stopped|not (coming|available|there))'
    '|water (supply )?(outages?|shortages?|failures?)|water tanks? (is |are )?(empty|dry)'
    '|taps? (are |is )?dry|dry taps?)\M';
  c_water_severe CONSTANT text :=
    '\m(no (running |drinking )?water (supply|at all|since|for)|no (running|drinking) water'
    '|water (supply )?(is |has |was )?(cut|stopped|gone)|water (supply )?(outages?|shortages?)'
    '|since (morning|yesterday|last night|night|evening|\d+)|(whole|all|entire) (day|night|morning)'
    '|for (\d+|two|three|four|five|six|many|several) (hours?|days?)|tanks? (is |are )?(empty|dry)'
    '|in (the |our |this )?(hostel|building|pg|campus|premises))\M';
  c_scope_wide CONSTANT text :=
    '\m((entire|whole|complete|full|total) (\S+ )?(hostel|building|pg|property|campus|premises)'
    '|all over (the )?(hostel|building|pg|campus|place)|(hostel|building|campus)[- ]wide'
    '|all (the )?(floors|blocks|wings|buildings)|every (room|floor|block|wing|bathroom|washroom)'
    '|everywhere|anywhere|no ?one has|nobody has|none of the rooms)\M';
  c_scope_area CONSTANT text :=
    '\m((entire|whole|complete|full) (\S+ )?(floor|block|wing|corridor)|(floor|block|wing)[- ]wide'
    '|all (the )?rooms)\M';
  c_scope_fixture CONSTANT text :=
    '\m(one|a|an|single|only one|just one|1|one of the|my|our|this|that|the|its) '
    '((?!(hostel|building|floor|block|wing|pg|campus)\M)\S+ )?'
    '(sockets?|plugs?|plug ?points?|points?|switch(es)?|switch ?boards?|boards?|lights?|bulbs?'
    '|tube ?lights?|fans?|taps?|showers?|geysers?|acs?|a/c|coolers?|heaters?|charging points?'
    '|mcbs?|outlets?|basins?|sinks?|flush(es)?|water ?purifiers?|ro)\M';
  -- Explicitly a single fixture: also caps the category default floor at MEDIUM.
  c_scope_single CONSTANT text :=
    '\m(one|a|an|single|only one|just one|1|one of the|(my|our|the) room.?s) '
    '((?!(hostel|building|floor|block|wing|pg|campus)\M)\S+ )?'
    '(sockets?|plugs?|plug ?points?|points?|switch(es)?|switch ?boards?|boards?|lights?|bulbs?'
    '|tube ?lights?|fans?|taps?|showers?|geysers?|acs?|a/c|coolers?|heaters?|charging points?'
    '|mcbs?|outlets?|basins?|sinks?|flush(es)?|water ?purifiers?|ro)\M';
  c_scope_room CONSTANT text :=
    '\m((my|our|this|that|the|his|her|their|one|a|single|whole|entire) (\S+ )?'
    '(room|bathroom|washroom|toilet|restroom|dorm\w*|cubicle)s?|room (no\.? ?|number |#)?\d+|in room'
    '|(on|in) (the |our |my )?(\S+ )?(floor|block|wing|corridor)'
    '|(\d+(st|nd|rd|th)|ground|top|first|second|third|fourth|fifth) floor|(block|wing|tower) [a-z0-9])\M';
  -- Step 4: alarm words that are ambiguous next to a finance word.
  c_urgent_soft CONSTANT text :=
    '\m(unsafe|danger\w*|emergenc\w*)\M';
  -- Step 5: keyword tiers.
  c_high CONSTANT text :=
    '\m(leak\w*|overflow\w*|block(ed|age)|clog\w*|chok(ed|ing)|sewage|sewer|drainage|no hot water|geyser'
    '|toilet (is )?(not working|broken|blocked)|no flush|lock (is )?(broken|not working|jammed)|broken lock'
    '|door (is )?(broken|jammed|not (closing|locking))|window (is )?broken|broken window|locked out'
    '|pests?|cockroach\w*|rats?|mice|bed ?bugs?|termites?|insects?|mosquito\w*|snakes?|scorpions?'
    '|dirty water|contaminat\w*|stale|spoil\w*|rotten|worms?|vomit\w*|diarrh\w*|fever|sick(?! of)|illness'
    '|mou?ld|fungus|cctv|security guards?|no (security )?guards?'
    '|no security(?! (deposit|money|amount|fee|fees|refund\w*|charge\w*|receipt\w*))'
    '|guards? (is |are |was |were )?(missing|absent|asleep|sleeping|not (present|available|there))'
    '|security (issue|concern|risk|problem|lapse)\w*'
    '|no (wifi|wi-fi|internet)|(wifi|wi-fi|internet) (is )?(down|dead))\M';
  c_medium CONSTANT text :=
    '\m(not working|stopped working|doesn.?t work|does not work|broken|repair\w*|fix\w*|faulty|damag\w*'
    '|malfunction\w*|loose|jammed|stuck|wifi|wi-fi|internet|network|router|slow|fans?|lights?|bulbs?'
    '|tube ?lights?|switch\w*|sockets?|plugs?|ac|a/c|air ?condition\w*|coolers?|heaters?|taps?|showers?'
    '|flush\w*|toilets?|washrooms?|bathrooms?|basins?|sinks?|pipes?|drains?|water|cupboards?|wardrobes?'
    '|almirah|beds?|mattress\w*|chairs?|tables?|desks?|doors?|windows?|curtains?|clean\w*|dirty|dust\w*'
    '|garbage|trash|dustbins?|smell\w*|odou?r|food|meals?|mess|laundry|noise|noisy|electricity|power'
    '|wiring)\M';
  c_low CONSTANT text :=
    '\m(suggest\w*|would like|would love|would be (nice|great|good)|it would help'
    '|(please|kindly) (add|provide|consider|arrange|install)|can (we|you) (please )?(add|get|have|provide)'
    '|feedback|ideas?|recommend\w*|cosmetic|paint\w*|scratch\w*|stains?|minor|not urgent|no hurry'
    '|whenever possible|aesthetic\w*|decorat\w*|colou?rs?|posters?|notice ?board|variety|menu'
    '|improve\w*|upgrade\w*)\M';
  v_text text;
  v_base text;
  v_floor text;
  v_finance boolean;
  v_power boolean;
  v_water boolean;
  v_outage text;
  v_tier text;
BEGIN
  -- The one normalised text every pattern runs over.
  v_text := regexp_replace(
    translate(lower(coalesce(_title, '') || ' ' || coalesce(_description, '')), E'‘’', ''''''),
    '\s+', ' ', 'g');
  v_text := regexp_replace(v_text, c_negated, ' ', 'g');
  v_base := CASE WHEN upper(_category_default) = ANY (c_levels) THEN upper(_category_default) ELSE 'MEDIUM' END;

  -- Step 1: a hard emergency wins over everything.
  IF v_text ~ c_urgent THEN
    RETURN 'URGENT';
  END IF;

  -- Step 2.
  v_finance := v_text ~ c_finance;

  -- Step 3: outage graded by scope (patterns only run when an outage is mentioned).
  v_power := v_text ~ c_power_out;
  v_water := v_text ~ c_water_out;
  v_outage := CASE
    WHEN NOT (v_power OR v_water OR v_text ~ c_light_out) THEN NULL
    WHEN v_text ~ c_scope_wide THEN 'URGENT'
    WHEN NOT (v_power OR v_water) THEN NULL      -- "no lights" alone is not an outage
    WHEN v_text ~ c_scope_area THEN 'HIGH'
    WHEN v_text ~ c_scope_fixture THEN NULL      -- one socket / bulb / tap: a local fault
    WHEN v_text ~ c_scope_room THEN 'HIGH'
    WHEN v_finance THEN NULL                     -- "power cut charges on my bill"
    WHEN v_power THEN 'URGENT'
    WHEN v_text ~ c_water_severe THEN 'URGENT'
    ELSE 'HIGH'
  END;
  IF v_outage = 'URGENT' THEN
    RETURN 'URGENT';
  END IF;

  -- Step 4.
  IF NOT v_finance AND v_text ~ c_urgent_soft THEN
    RETURN 'URGENT';
  END IF;

  -- Step 5.
  v_tier := CASE
    WHEN v_outage = 'HIGH' OR v_text ~ c_high THEN 'HIGH'
    WHEN v_finance OR v_text ~ c_medium THEN 'MEDIUM'
    WHEN v_text ~ c_low THEN 'LOW'
    ELSE NULL
  END;

  -- The category default is the floor, capped at MEDIUM for finance queries and single fixtures.
  v_floor := CASE
    WHEN v_base IN ('HIGH', 'URGENT') AND (v_finance OR v_text ~ c_scope_single) THEN 'MEDIUM'
    ELSE v_base
  END;

  IF v_tier IS NULL THEN
    RETURN v_floor;
  END IF;
  IF v_tier = 'LOW' THEN
    -- A suggestion stays LOW unless the owner marked the category HIGH / URGENT (e.g. Security).
    RETURN CASE WHEN v_floor IN ('HIGH', 'URGENT') THEN v_floor ELSE 'LOW' END;
  END IF;
  -- HIGH / MEDIUM: the floor applies.
  RETURN c_levels[greatest(array_position(c_levels, v_tier), array_position(c_levels, v_floor))];
END $$;

COMMENT ON FUNCTION public.fn_complaint_classify_priority(text, text, text) IS
  'CMP1: deterministic complaint priority from whole-word title + description patterns (negated alarm words removed). URGENT only for hard emergencies (fire, smoke, sparks, shock, gas, violence, ragging, theft, medical, flooding, lift stuck, collapse), a hostel-wide or unscoped power outage, a hostel-wide or prolonged water outage, or unsafe/danger/emergency without a finance word. Finance words (deposit, refund, fee, receipt ...) are a MEDIUM query and cap the category default at MEDIUM; a single fixture ("one socket") is a local MEDIUM fault. Otherwise HIGH (hygiene, leaks, broken locks, room/floor outages) > MEDIUM (maintenance) > LOW (cosmetic, suggestions) over the category default floor. Used by trg_complaints_auto_priority on every insert.';

REVOKE ALL ON FUNCTION public.fn_complaint_classify_priority(text, text, text) FROM PUBLIC, anon;
-- Pure function over its arguments (no table access): clients may call it to preview a priority.
GRANT EXECUTE ON FUNCTION public.fn_complaint_classify_priority(text, text, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 2. BEFORE INSERT: priority comes from the classifier only
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER like fn_complaint_set_sla_due: every role that may insert a complaint can read its
-- category (the SLA trigger already depends on that). A category the inserter cannot see makes the
-- SLA trigger reject the row anyway.
CREATE OR REPLACE FUNCTION public.fn_complaint_auto_priority()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_default text;
BEGIN
  SELECT cc.default_priority INTO v_default
    FROM public.complaint_categories cc
   WHERE cc.id = NEW.category_id;
  NEW.priority := public.fn_complaint_classify_priority(NEW.title, NEW.description, v_default);
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.fn_complaint_auto_priority() IS
  'CMP1 BEFORE INSERT trigger on complaints: sets priority from fn_complaint_classify_priority, ignoring any client value. Fires before trg_complaints_sla_due (name order).';

REVOKE ALL ON FUNCTION public.fn_complaint_auto_priority() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_complaints_auto_priority ON public.complaints;
CREATE TRIGGER trg_complaints_auto_priority
  BEFORE INSERT ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.fn_complaint_auto_priority();

-- The SLA trigger no longer touches priority (it used to replace MEDIUM with the category default,
-- which would undo a classifier MEDIUM). It still computes sla_due_at from the category SLA.
CREATE OR REPLACE FUNCTION public.fn_complaint_set_sla_due()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_mins int;
BEGIN
  SELECT cc.sla_minutes INTO v_mins
    FROM public.complaint_categories cc
   WHERE cc.id = NEW.category_id;
  IF v_mins IS NULL THEN
    RAISE EXCEPTION 'Complaint category % not found', NEW.category_id;
  END IF;
  NEW.sla_due_at := now() + make_interval(mins => v_mins);
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.fn_complaint_set_sla_due() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. BEFORE UPDATE: complaint content is immutable
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER: it reads only the request JWT (auth.role()) and, for the FK SET NULL case, the
-- block / room / bed tables as the table owner the referential-integrity action runs as.
CREATE OR REPLACE FUNCTION public.fn_complaint_guard_immutable_content()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_changed text[] := ARRAY[]::text[];
  v_fk_action boolean;
BEGIN
  -- No JWT at all: migrations, the SQL console, pg_cron. Every API caller (anon, authenticated,
  -- service_role) carries one, also inside SECURITY DEFINER functions it calls.
  IF auth.role() IS NULL THEN
    RETURN NEW;
  END IF;

  -- ON DELETE SET NULL from blocks / rooms / beds: fired by the RI trigger (depth > 1), executed as
  -- the complaints table owner, never as a client role.
  v_fk_action := pg_trigger_depth() > 1
                 AND current_user NOT IN ('anon', 'authenticated', 'service_role');

  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN v_changed := array_append(v_changed, 'tenant'); END IF;
  IF NEW.property_id IS DISTINCT FROM OLD.property_id THEN v_changed := array_append(v_changed, 'property'); END IF;
  IF NEW.block_id IS DISTINCT FROM OLD.block_id
     AND NOT (v_fk_action AND NEW.block_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.blocks b WHERE b.id = OLD.block_id)) THEN
    v_changed := array_append(v_changed, 'block');
  END IF;
  IF NEW.room_id IS DISTINCT FROM OLD.room_id
     AND NOT (v_fk_action AND NEW.room_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.id = OLD.room_id)) THEN
    v_changed := array_append(v_changed, 'room');
  END IF;
  IF NEW.bed_id IS DISTINCT FROM OLD.bed_id
     AND NOT (v_fk_action AND NEW.bed_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM public.beds bd WHERE bd.id = OLD.bed_id)) THEN
    v_changed := array_append(v_changed, 'bed');
  END IF;
  IF NEW.student_id IS DISTINCT FROM OLD.student_id THEN v_changed := array_append(v_changed, 'student'); END IF;
  IF NEW.category_id IS DISTINCT FROM OLD.category_id THEN v_changed := array_append(v_changed, 'category'); END IF;
  IF NEW.complaint_number IS DISTINCT FROM OLD.complaint_number THEN v_changed := array_append(v_changed, 'complaint number'); END IF;
  IF NEW.title IS DISTINCT FROM OLD.title THEN v_changed := array_append(v_changed, 'title'); END IF;
  IF NEW.description IS DISTINCT FROM OLD.description THEN v_changed := array_append(v_changed, 'description'); END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN v_changed := array_append(v_changed, 'priority'); END IF;
  IF NEW.is_anonymous IS DISTINCT FROM OLD.is_anonymous THEN v_changed := array_append(v_changed, 'anonymity'); END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN v_changed := array_append(v_changed, 'raised by'); END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN v_changed := array_append(v_changed, 'raised time'); END IF;

  IF cardinality(v_changed) > 0 THEN
    RAISE EXCEPTION 'A complaint can''t be edited once it is raised (%). Only its status and assigned warden can change.',
      array_to_string(v_changed, ', ')
      USING ERRCODE = '42501', HINT = 'COMPLAINT_IMMUTABLE';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.fn_complaint_guard_immutable_content() IS
  'CMP1 BEFORE UPDATE trigger on complaints: content columns (tenant, property, block, room, bed, student, category, number, title, description, priority, is_anonymous, created_by, created_at) never change for any caller with a request JWT (42501, HINT COMPLAINT_IMMUTABLE). Exempt: sessions without a JWT and the FK ON DELETE SET NULL of a deleted block/room/bed.';

REVOKE ALL ON FUNCTION public.fn_complaint_guard_immutable_content() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_complaints_immutable_content ON public.complaints;
CREATE TRIGGER trg_complaints_immutable_content
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.fn_complaint_guard_immutable_content();

-- -----------------------------------------------------------------------------
-- 4. fn_admin_update_complaint (B22): status / assignment / resolution only
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_update_complaint(p_complaint_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  c public.complaints%ROWTYPE;
  v_key text;
  v_uuid uuid;
  v_ts timestamptz;
  v_assignee uuid;
  v_target text;
  v_summary text;
  v_entering boolean;
  v_locked boolean;
  v_sets text[] := ARRAY[]::text[];
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed text[] := ARRAY[]::text[];
  v_status text;
  c_ws CONSTANT text :=
    '^[\s   -     　﻿]+|[\s   -     　﻿]+$';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000', HINT = 'NOT_AUTHENTICATED';
  END IF;

  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN
    RAISE EXCEPTION 'The patch must be a JSON object' USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
  END IF;
  -- title / description / category_id / priority / sla_due_at stay accepted here so a client that
  -- sends its whole form keeps working when those values are unchanged (checked below).
  FOR v_key IN SELECT jsonb_object_keys(p_patch) LOOP
    IF v_key NOT IN ('title', 'description', 'category_id', 'priority', 'status',
                     'resolution_summary', 'assigned_to', 'sla_due_at') THEN
      RAISE EXCEPTION 'The field "%" cannot be changed here', v_key
        USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
    END IF;
    -- Only assigned_to and resolution_summary may be null; every value must be a JSON string.
    IF jsonb_typeof(p_patch -> v_key) = 'null' THEN
      IF v_key NOT IN ('assigned_to', 'resolution_summary') THEN
        RAISE EXCEPTION 'The field "%" cannot be empty', v_key
          USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
      END IF;
    ELSIF jsonb_typeof(p_patch -> v_key) <> 'string' THEN
      RAISE EXCEPTION 'The field "%" must be text', v_key
        USING ERRCODE = '22023', HINT = 'COMPLAINT_PATCH_INVALID';
    END IF;
  END LOOP;

  SELECT * INTO c FROM public.complaints
   WHERE id = p_complaint_id AND deleted_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This complaint could not be found.' USING ERRCODE = 'P0002', HINT = 'COMPLAINT_NOT_FOUND';
  END IF;

  IF NOT private.is_hostel_admin(v_uid, c.tenant_id, c.property_id) THEN
    RAISE EXCEPTION 'Only a Hostel Admin can manage this property''s complaints.'
      USING ERRCODE = '42501', HINT = 'COMPLAINT_FORBIDDEN';
  END IF;

  -- ---- content and SLA due: read-only (CMP1); repeating the stored value is a no-op ----
  v_locked := false;
  IF p_patch ? 'title' AND btrim(p_patch ->> 'title') IS DISTINCT FROM btrim(c.title) THEN
    v_locked := true;
  END IF;
  IF p_patch ? 'description' AND btrim(p_patch ->> 'description') IS DISTINCT FROM btrim(c.description) THEN
    v_locked := true;
  END IF;
  IF p_patch ? 'priority' AND (p_patch ->> 'priority') IS DISTINCT FROM c.priority THEN
    v_locked := true;
  END IF;
  IF p_patch ? 'category_id' THEN
    BEGIN
      v_uuid := (p_patch ->> 'category_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      v_uuid := NULL;
    END;
    IF v_uuid IS DISTINCT FROM c.category_id THEN
      v_locked := true;
    END IF;
  END IF;
  IF p_patch ? 'sla_due_at' THEN
    BEGIN
      v_ts := (p_patch ->> 'sla_due_at')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_ts := NULL;
    END;
    IF v_ts IS DISTINCT FROM c.sla_due_at THEN
      v_locked := true;
    END IF;
  END IF;
  IF v_locked THEN
    RAISE EXCEPTION 'A complaint can''t be edited once it is raised. Only its status and assigned warden can change.'
      USING ERRCODE = '42501', HINT = 'COMPLAINT_IMMUTABLE';
  END IF;

  -- ---- assignee (web assertWarden) ----
  v_assignee := c.assigned_to;
  IF p_patch ? 'assigned_to' THEN
    BEGIN
      v_assignee := (p_patch ->> 'assigned_to')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'That warden can''t take complaints for this property or block.'
        USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_INVALID';
    END;
    IF v_assignee IS DISTINCT FROM c.assigned_to THEN
      IF v_assignee IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.role_assignments ra
         WHERE ra.user_id = v_assignee
           AND ra.tenant_id = c.tenant_id
           AND ra.property_id = c.property_id
           AND ra.role = 'WARDEN'::public.app_role
           AND ra.is_active
           AND (ra.block_id IS NULL OR ra.block_id = c.block_id)
           AND (ra.permissions ->> 'complaints') IS DISTINCT FROM 'false'
      ) THEN
        RAISE EXCEPTION 'That warden can''t take complaints for this property or block.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_INVALID';
      END IF;
      v_sets := array_append(v_sets, format('assigned_to = %L', v_assignee));
      v_sets := array_append(v_sets, CASE WHEN v_assignee IS NULL THEN 'assigned_at = NULL'
                                          ELSE 'assigned_at = now()' END);
      v_changed := array_append(v_changed, 'assigned_to');
      v_before := v_before || jsonb_build_object('assigned_to', c.assigned_to, 'assigned_at', c.assigned_at);
      v_after := v_after || jsonb_build_object('assigned_to', v_assignee,
                                               'assigned_at', CASE WHEN v_assignee IS NULL THEN NULL ELSE now() END);
    END IF;
  END IF;

  -- ---- status (web COMPLAINT_STATUS_TRANSITIONS / assertTransition) ----
  v_target := coalesce(p_patch ->> 'status', c.status);
  -- Assigning a warden to an open complaint moves it to Assigned (same as the Assign action).
  IF NOT (p_patch ? 'status')
     AND v_assignee IS NOT NULL
     AND v_assignee IS DISTINCT FROM c.assigned_to
     AND c.status IN ('OPEN', 'REOPENED') THEN
    v_target := 'ASSIGNED';
  END IF;
  IF v_target NOT IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_STUDENT', 'RESOLVED',
                      'CLOSED', 'REOPENED', 'CANCELLED') THEN
    RAISE EXCEPTION 'Unknown complaint status' USING ERRCODE = '22023', HINT = 'COMPLAINT_STATUS_INVALID';
  END IF;
  IF v_target <> c.status THEN
    IF v_target = 'CLOSED' THEN
      RAISE EXCEPTION 'Complaints close automatically 48 hours after they are resolved.'
        USING ERRCODE = '23514', HINT = 'COMPLAINT_CLOSE_AUTOMATIC';
    END IF;
    IF v_target = 'REOPENED' THEN
      RAISE EXCEPTION 'Use the reopen override to reopen a resolved or closed complaint.'
        USING ERRCODE = '23514', HINT = 'COMPLAINT_USE_REOPEN_OVERRIDE';
    END IF;
    -- Parenthesized: PL/pgSQL would otherwise end the IF condition at the CASE's first THEN.
    IF NOT (CASE c.status
              WHEN 'OPEN'                THEN v_target IN ('ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
              WHEN 'ASSIGNED'            THEN v_target IN ('IN_PROGRESS', 'RESOLVED')
              WHEN 'IN_PROGRESS'         THEN v_target IN ('RESOLVED')
              WHEN 'REOPENED'            THEN v_target IN ('ASSIGNED', 'IN_PROGRESS', 'RESOLVED')
              WHEN 'WAITING_FOR_STUDENT' THEN v_target IN ('IN_PROGRESS', 'RESOLVED')
              ELSE false
            END) THEN
      RAISE EXCEPTION 'A % complaint can''t be moved to %.',
        lower(replace(c.status, '_', ' ')), lower(replace(v_target, '_', ' '))
        USING ERRCODE = '23514', HINT = 'COMPLAINT_TRANSITION_INVALID';
    END IF;
    v_sets := array_append(v_sets, format('status = %L', v_target));
    v_changed := array_append(v_changed, 'status');
    v_before := v_before || jsonb_build_object('status', c.status);
    v_after := v_after || jsonb_build_object('status', v_target);
  END IF;
  IF v_target = 'ASSIGNED' AND v_assignee IS NULL THEN
    RAISE EXCEPTION 'An assigned complaint needs a warden.'
      USING ERRCODE = '22023', HINT = 'COMPLAINT_ASSIGNEE_REQUIRED';
  END IF;

  -- ---- resolution summary (only meaningful for a resolved target, as on web) ----
  IF v_target = 'RESOLVED' THEN
    v_entering := c.status <> 'RESOLVED';
    IF v_entering
       OR (p_patch ? 'resolution_summary'
           AND coalesce(p_patch ->> 'resolution_summary', '') IS DISTINCT FROM coalesce(c.resolution_summary, '')) THEN
      v_summary := regexp_replace(coalesce(p_patch ->> 'resolution_summary', ''), c_ws, '', 'g');
      IF char_length(v_summary) < 3 THEN
        RAISE EXCEPTION 'Please enter at least 3 characters for the resolution summary.'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_SUMMARY_REQUIRED';
      END IF;
      IF char_length(v_summary) > 2000 THEN
        RAISE EXCEPTION 'The resolution summary is too long (maximum 2000 characters).'
          USING ERRCODE = '22023', HINT = 'COMPLAINT_SUMMARY_INVALID';
      END IF;
      IF v_summary IS DISTINCT FROM c.resolution_summary THEN
        v_sets := array_append(v_sets, format('resolution_summary = %L', v_summary));
        v_changed := array_append(v_changed, 'resolution_summary');
        v_before := v_before || jsonb_build_object('resolution_summary', c.resolution_summary);
        v_after := v_after || jsonb_build_object('resolution_summary', v_summary);
      END IF;
    END IF;
    IF v_entering THEN
      v_sets := array_append(v_sets, format('resolved_by = %L', v_uid));
      v_before := v_before || jsonb_build_object('resolved_by', c.resolved_by);
      v_after := v_after || jsonb_build_object('resolved_by', v_uid);
    END IF;
  END IF;

  IF cardinality(v_sets) = 0 THEN
    RETURN jsonb_build_object('id', c.id, 'complaint_number', c.complaint_number,
                              'status', c.status, 'changed', '[]'::jsonb);
  END IF;

  -- Every value above is a literal quoted with %L, so the statement carries no caller-controlled SQL.
  EXECUTE format('UPDATE public.complaints SET %s WHERE id = %L RETURNING status',
                 array_to_string(v_sets, ', '), c.id)
     INTO v_status;

  INSERT INTO public.audit_logs (tenant_id, property_id, actor_user_id, action, entity_type, entity_id,
                                 before_data, after_data, metadata)
  VALUES (c.tenant_id, c.property_id, v_uid, 'COMPLAINT_UPDATED_BY_ADMIN', 'complaints', c.id,
          v_before, v_after,
          jsonb_build_object('complaint_number', c.complaint_number, 'channel', 'mobile'));

  RETURN jsonb_build_object('id', c.id, 'complaint_number', c.complaint_number,
                            'status', v_status, 'changed', to_jsonb(v_changed));
END $$;

COMMENT ON FUNCTION public.fn_admin_update_complaint(uuid, jsonb) IS
  'B22 + CMP1: Hostel Admin (property-scoped) changes a complaint''s status, assigned warden and resolution summary. Content and SLA due are read-only: a differing title/description/category_id/priority/sla_due_at raises 42501 COMPLAINT_IMMUTABLE; the same value is ignored.';

REVOKE ALL ON FUNCTION public.fn_admin_update_complaint(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_update_complaint(uuid, jsonb) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Capability
-- -----------------------------------------------------------------------------
INSERT INTO public.backend_capabilities (key) VALUES ('CMP1') ON CONFLICT DO NOTHING;

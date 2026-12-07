import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import FeedCard, { FeedSkeleton } from '../components/FeedCard.jsx'
import FeedFilters from '../components/FeedFilters.jsx'
import LoadMore from '../components/LoadMore.jsx'
import { useAppData } from '../hooks/useAppData.js'
import { feedGrade, feedSubject, saveFeedGrade, saveFeedSubject } from '../lib/feedSubject.js'
import { usePagedExplanations } from '../hooks/usePagedExplanations.js'

// "No grade 8 explanations in Biology yet." and the other combinations.
function emptyMessage(subject, grade) {
  const what = grade === 'all' ? '' : `grade ${grade} `
  if (subject === 'all') {
    return grade === 'all'
      ? 'No explanations yet. Explain something you know well and help a classmate.'
      : `No ${what}explanations yet. Be the first to write one!`
  }
  return grade === 'all'
    ? `No ${subject} explanations yet. Be the first to explain a ${subject} topic!`
    : `No ${what}explanations in ${subject} yet. Be the first to write one!`
}

export default function FeedPage() {
  const { userById } = useAppData()
  // The filters live in the address (?subject=Biology&grade=10) so Back keeps
  // them; without them (e.g. the Feed tab) the last choices are used.
  const [params, setParams] = useSearchParams()
  const subject = feedSubject(params.get('subject'))
  const grade = feedGrade(params.get('grade'))
  const { items, isLoading, error, hasMore, loadingMore, loadMore } = usePagedExplanations({
    subject,
    grade,
  })

  // Remember the filters on screen, however they got there (tap, link, Back).
  useEffect(() => {
    saveFeedSubject(subject)
    saveFeedGrade(grade)
  }, [subject, grade])

  // Writes both filters to the address; 'all' leaves a filter out.
  function show(nextSubject, nextGrade) {
    // Saved here too: "All" clears the address, and without this the remembered
    // choice would come straight back (React review, 3 Dec).
    saveFeedSubject(nextSubject)
    saveFeedGrade(nextGrade)
    const next = {}
    if (nextSubject !== 'all') next.subject = nextSubject
    if (nextGrade !== 'all') next.grade = String(nextGrade)
    setParams(next, { replace: true })
  }

  // Writing from a filtered feed starts in that subject.
  const writeLink = subject === 'all' ? '/write' : `/write?subject=${encodeURIComponent(subject)}`

  return (
    <section className="feed-page">
      <div className="feed-head">
        <h2>Explanation board</h2>
        {/* Desktop: a big button by the title. Phones get the floating one below. */}
        <Link to={writeLink} className="primary link-btn write-cta">
          Write an explanation
        </Link>
      </div>
      <FeedFilters
        subject={subject}
        grade={grade}
        onSubjectChange={(next) => show(next, grade)}
        onGradeChange={(next) => show(subject, next)}
      />
      <p className="hint">
        Vote once if an explanation helped you. You cannot vote on your own
        post. Add a comment and a 1–5 clarity rating. Votes raise the author’s
        reputation in that subject, which sets their label: New, Trusted, or Top
        explainer.
      </p>
      {isLoading ? (
        <FeedSkeleton />
      ) : items.length === 0 && !error ? (
        <div className="empty empty-prompt">
          <p>{emptyMessage(subject, grade)}</p>
          <Link to={writeLink} className="primary link-btn">
            Write an explanation
          </Link>
        </div>
      ) : (
        <div className="stack">
          {items.map((item) => (
            <FeedCard key={item.id} item={item} author={userById[item.authorId]} />
          ))}
        </div>
      )}
      {!isLoading && (
        <LoadMore hasMore={hasMore} loadingMore={loadingMore} error={error} onLoadMore={loadMore} />
      )}
      <Link to={writeLink} className="write-fab" aria-label="Write an explanation">
        <span aria-hidden="true">+</span> Write
      </Link>
    </section>
  )
}
